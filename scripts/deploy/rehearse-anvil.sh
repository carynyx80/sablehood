#!/usr/bin/env bash
# Local rehearsal of the deploy pipeline (scripts/deploy/deploy.sh) on anvil with the chain id set to Robinhood
# Chain testnet (46630). Everything here is LOCAL TEST DATA and must never be used on a real network:
#   - keys: anvil's well-known development accounts;
#   - guardian root: keccak256 of a fixed string (no WOTS+ tree behind it);
#   - Bitcoin: the real mainnet checkpoint at height 2016 from kat/btc.json and the public BIP-32 test-vector
#     xpubs from the same file (published test keys, never for funds);
#   - sequencer feed: the test-only MockAggregator from packages/contracts/test, deployed by another account.
# Output goes to deployments/.rehearsal (gitignored); the real deployments/ directory is not touched.
#
#   scripts/deploy/rehearse-anvil.sh            (FORGE_OFFLINE=1 for sandboxes without solc downloads)
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PORT="${PORT:-8645}"
RPC="http://127.0.0.1:$PORT"
OUT="$ROOT/deployments/.rehearsal"
KAT="$ROOT/kat/btc.json"

# anvil development accounts 0..9 (public, deterministic from anvil's default mnemonic)
mapfile -t KEYS < <(
  printf '%s\n' \
    0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80 \
    0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d \
    0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a \
    0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6 \
    0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a \
    0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba \
    0x92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e \
    0x4bbbf85ce3377467afe5d46f804f221813b2bb87f24d81f60f1fcdbf7cbf4356 \
    0xdbda1821b80551c9d65939329250298aa3472ba22feea921c0cf5d620ea67b97 \
    0x2a871d0798f97d79848a013d4936a73bf4cc922c825d33c1cf7073dff6d409c6
)
addr() { cast wallet address --private-key "${KEYS[$1]}"; }

rm -rf "$OUT"
mkdir -p "$OUT"
anvil --chain-id 46630 --port "$PORT" --silent &
ANVIL=$!
trap 'kill $ANVIL 2>/dev/null || true' EXIT
for _ in $(seq 1 100); do
  if cast chain-id --rpc-url "$RPC" >/dev/null 2>&1; then break; fi
  sleep 0.1
done

OFFLINE=()
if [[ "${FORGE_OFFLINE:-0}" == 1 ]]; then OFFLINE=(--offline); fi
FEED="$(cd "$ROOT/packages/contracts" && forge create "${OFFLINE[@]}" test/perps/mocks/MockAggregator.sol:MockAggregator \
  --rpc-url "$RPC" --private-key "${KEYS[9]}" --broadcast --constructor-args 0 | awk '/^Deployed to:/ {print $3}')"
[[ "$FEED" =~ ^0x[0-9a-fA-F]{40}$ ]] || { echo "could not deploy the rehearsal feed" >&2; exit 1; }
echo "rehearsal sequencer feed (test mock): $FEED"

ENV_FILE="$OUT/rehearsal.env"
sed -e "s#^RPC_PUBLIC=.*#RPC_PUBLIC=$RPC#" "$ROOT/deploy/robinhood-testnet.env" >"$ENV_FILE"
printf 'SEQUENCER_FEED=%s\nMIN_EXECUTION_FEE=100\n' "$FEED" >>"$ENV_FILE"

export NETWORK=testnet DEPLOY_ENV_FILE="$ENV_FILE" DEPLOYMENTS_SUBDIR=.rehearsal BUILD_HASHES_OUT="$OUT/build-hashes.json"
export DEPLOYER_PRIVATE_KEY="${KEYS[0]}"
MULTISIG_OWNERS="$(addr 1),$(addr 2),$(addr 3)"
GUARDIAN_ROOT="$(cast keccak "rehearsal guardian root (no tree behind it)")"
export MULTISIG_OWNERS GUARDIAN_ROOT MULTISIG_THRESHOLD=2
export BTC_NETWORK=mainnet
BTC_CHECKPOINT_HEADER="$(jq -r .chains.early.checkpoint.header "$KAT")"
BTC_CHECKPOINT_HEIGHT="$(jq -r .chains.early.checkpoint.height "$KAT")"
BTC_CHECKPOINT_CHAINWORK="$(jq -r .chains.early.checkpoint.chainwork "$KAT")"
BTC_PRIOR_TIMESTAMPS="$(jq -r '.chains.early.checkpoint.priorTimestamps | map(tostring) | join(",")' "$KAT")"
CUSTODY_XPUBS="$(jq -r '.addresses.depositXpubs | join(",")' "$KAT")"
export BTC_CHECKPOINT_HEADER BTC_CHECKPOINT_HEIGHT BTC_CHECKPOINT_CHAINWORK BTC_PRIOR_TIMESTAMPS CUSTODY_XPUBS
BRIDGE_OPERATOR="$(addr 4)"
RESERVES_ATTESTER="$(addr 5)"
PAUSE_GUARDIANS="$(addr 6)"
export BRIDGE_OPERATOR RESERVES_ATTESTER PAUSE_GUARDIANS

echo "### 1. wrong chain: an env file expecting 4663 against this 46630 RPC must be refused"
sed -e 's/^CHAIN_ID=.*/CHAIN_ID=4663/' "$ENV_FILE" >"$OUT/wrong-chain.env"
if DEPLOY_ENV_FILE="$OUT/wrong-chain.env" STEPS=governance bash "$ROOT/scripts/deploy/deploy.sh"; then
  echo "rehearsal FAILED: wrong chain id was not refused" >&2
  exit 1
fi

echo "### 2. stage 1 before governance must be refused"
if STEPS=stage1 bash "$ROOT/scripts/deploy/deploy.sh"; then
  echo "rehearsal FAILED: stage 1 ran without governance" >&2
  exit 1
fi

echo "### 3. governance alone"
STEPS=governance bash "$ROOT/scripts/deploy/deploy.sh"

echo "### 4. all: governance is skipped, stages 1-3 are deployed"
STEPS=all bash "$ROOT/scripts/deploy/deploy.sh"

echo "### 5. all again: everything recorded, nothing deployed, wiring re-verified"
NONCE_BEFORE="$(cast nonce "$(addr 0)" --rpc-url "$RPC")"
STEPS=all bash "$ROOT/scripts/deploy/deploy.sh"
[[ "$(cast nonce "$(addr 0)" --rpc-url "$RPC")" == "$NONCE_BEFORE" ]] || { echo "rehearsal FAILED: re-run sent transactions" >&2; exit 1; }

echo "### 6. a stage that is already recorded cannot be deployed twice"
if STEPS=stage1 bash "$ROOT/scripts/deploy/deploy.sh"; then
  echo "rehearsal FAILED: stage 1 deployed twice" >&2
  exit 1
fi

node "$ROOT/scripts/deploy/assemble-deployments.mjs" --chain 46630 --dir "$OUT" --check
echo "rehearsal OK: $OUT/46630.json"
