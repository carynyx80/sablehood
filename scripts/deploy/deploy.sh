#!/usr/bin/env bash
# Planned deployment of Sablehood's contracts to Robinhood Chain (run by .github/workflows/deploy.yml; also
# runnable against a local anvil for a rehearsal). See docs/deploy.md.
#
# Environment:
#   NETWORK                 testnet | mainnet                     (selects deploy/robinhood-<NETWORK>.env)
#   STEPS                   governance | stage1 | stage2 | stage3 | all
#   DEPLOYER_PRIVATE_KEY    the deployer key (GitHub secret; never printed, never written to disk)
#   CONFIRM                 must equal "mainnet" when NETWORK=mainnet
#   RPC_URL                 optional: overrides RPC_PUBLIC from the env file (e.g. a keyed provider URL)
#   DEPLOY_ENV_FILE         optional: another env file (local rehearsal only)
#   FORGE_OFFLINE=1         optional: pass --offline to forge (sandboxes without network for solc downloads)
#   DEPLOYMENTS_SUBDIR      optional: write under deployments/<subdir> instead of deployments/ (rehearsal only)
#   BUILD_HASHES_OUT        optional: build-hash record path (default docs/build-hashes/<chainId>.json)
#   MULTISIG_OWNERS, MULTISIG_THRESHOLD, GUARDIAN_ROOT            governance inputs
#   BTC_CHECKPOINT_HEADER, BTC_CHECKPOINT_HEIGHT, BTC_CHECKPOINT_CHAINWORK, BTC_PRIOR_TIMESTAMPS,
#   CUSTODY_XPUBS, BRIDGE_OPERATOR, RESERVES_ATTESTER, PAUSE_GUARDIANS                  stage 2 inputs
#   PERPS_COLLATERAL        optional: an existing 8-decimal BTC token (e.g. cbBTC) as perps collateral instead of
#                           SableSats; stage 3 then runs without stage 2. Stage 2's planned nonce slots are used up
#                           first with zero-value self-transfers, so every stage 3 address stays on the plan (and on
#                           the governor's immutable allowlist). Stage 2 can no longer be deployed on this plan after.
#
# For every stage: the chain id and EVM opcode support are checked first; the forge script is simulated against
# the RPC without --broadcast (stage files go to deployments/.sim); the deployer balance is checked against the
# simulated gas at the current gas price; only then is it broadcast with --slow. Afterwards the stage files are
# merged into deployments/<chainId>.json, deploy tx hashes and blocks are filled from the broadcast receipts
# (scripts/build-hashes.mjs, which also compares on-chain code with the build), and the admin wiring is read
# back with cast (scripts/deploy/verify-wiring.sh).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CONTRACTS="$ROOT/packages/contracts"

fail() {
  echo "::error::$*" >&2
  exit 1
}
note() { echo "::notice::$*"; }
summary() { if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then echo "$*" >>"$GITHUB_STEP_SUMMARY"; fi; }

# ------------------------------------------------------------------ inputs
NETWORK="${NETWORK:-}"
STEPS="${STEPS:-}"
case "$NETWORK" in testnet | mainnet) ;; *) fail "NETWORK must be testnet or mainnet (got '${NETWORK}')" ;; esac
case "$STEPS" in governance | stage1 | stage2 | stage3 | all) ;; *) fail "STEPS must be governance, stage1, stage2, stage3 or all (got '${STEPS}')" ;; esac
if [[ "$NETWORK" == mainnet && "${CONFIRM:-}" != mainnet ]]; then
  fail "mainnet deploy refused: the confirm input must be exactly 'mainnet'"
fi
[[ -n "${DEPLOYER_PRIVATE_KEY:-}" ]] || fail "DEPLOYER_PRIVATE_KEY is not set (GitHub secret)"

ENV_FILE="${DEPLOY_ENV_FILE:-$ROOT/deploy/robinhood-$NETWORK.env}"
[[ -f "$ENV_FILE" ]] || fail "env file not found: $ENV_FILE"
set -a
# shellcheck disable=SC1090
. "$ENV_FILE"
set +a
for v in CHAIN_ID RPC_PUBLIC FEE_RECIPIENT; do
  [[ -n "${!v:-}" ]] || fail "$v missing from $ENV_FILE"
done
if [[ "$NETWORK" == mainnet && "$CHAIN_ID" != 4663 ]]; then fail "mainnet env file must have CHAIN_ID=4663"; fi
if [[ "$NETWORK" == testnet && "$CHAIN_ID" != 46630 && -z "${DEPLOY_ENV_FILE:-}" ]]; then fail "testnet env file must have CHAIN_ID=46630"; fi
RPC="${RPC_URL:-$RPC_PUBLIC}"
export GIT_COMMIT="${GIT_COMMIT:-$(git -C "$ROOT" rev-parse HEAD)}"
FORGE_FLAGS=()
if [[ "${FORGE_OFFLINE:-0}" == 1 ]]; then FORGE_FLAGS+=(--offline); fi

SUB="${DEPLOYMENTS_SUBDIR:-}"
[[ -z "$SUB" || "$SUB" =~ ^[A-Za-z0-9._-]+$ ]] || fail "DEPLOYMENTS_SUBDIR must be a plain directory name"
DEP_DIR="$ROOT/deployments${SUB:+/$SUB}"
mkdir -p "$DEP_DIR" "$DEP_DIR/.sim"
# forge runs from packages/contracts; foundry.toml grants it read-write on ../../deployments only
export DEPLOYMENTS_DIR="../../deployments${SUB:+/$SUB}"
SIM_DIR="$DEPLOYMENTS_DIR/.sim"

is_addr() { [[ "$1" =~ ^0x[0-9a-fA-F]{40}$ ]]; }
lower() { tr '[:upper:]' '[:lower:]' <<<"$1"; }
bigint_ge() { node -e 'process.exit(BigInt(process.argv[1]) >= BigInt(process.argv[2]) ? 0 : 1)' "$1" "$2"; }

# ------------------------------------------------------------------ preflight (once)
echo "== preflight: $NETWORK (expected chain id $CHAIN_ID)"
GOT_CHAIN="$(cast chain-id --rpc-url "$RPC")" || fail "RPC did not answer eth_chainId: $RPC"
[[ "$GOT_CHAIN" == "$CHAIN_ID" ]] || fail "RPC chain id is $GOT_CHAIN, expected $CHAIN_ID: refusing to deploy"
note "eth_chainId = $GOT_CHAIN (expected $CHAIN_ID)"
summary "- eth_chainId: \`$GOT_CHAIN\` (expected \`$CHAIN_ID\`)"

# V3: the contracts are compiled for evm_version=cancun; the chain must execute PUSH0, TLOAD and MCOPY.
if ! cast call --rpc-url "$RPC" --create 0x5f5c505f5f5f5e00 >/dev/null 2>&1; then
  fail "V3: the chain rejected PUSH0/TLOAD/MCOPY in eth_call; the cancun build cannot be deployed here"
fi
note "V3 probe: PUSH0, TLOAD, MCOPY executed by the chain (eth_call create)"
summary "- V3 opcode probe (PUSH0, TLOAD, MCOPY via eth_call create): accepted"

DEPLOYER="$(cast wallet address --private-key "$DEPLOYER_PRIVATE_KEY")"
BALANCE="$(cast balance "$DEPLOYER" --rpc-url "$RPC")"
note "deployer $DEPLOYER balance $BALANCE wei"
summary "- deployer: \`$DEPLOYER\`, balance \`$BALANCE\` wei"
[[ "$BALANCE" != 0 ]] || fail "deployer $DEPLOYER has no ETH on chain $CHAIN_ID"
if [[ ! -f "$DEP_DIR/$CHAIN_ID.governance.json" ]]; then
  # The guardian's WOTS+ tree is bound to a contract address (the /offline page's "contract" field): these are
  # the addresses governance gets if it is deployed now, before the deployer sends any other transaction.
  NONCE="$(cast nonce "$DEPLOYER" --rpc-url "$RPC")"
  PLANNED_MULTISIG="$(cast compute-address "$DEPLOYER" --nonce "$NONCE" | awk '{print $NF}')"
  PLANNED_GOVERNOR="$(cast compute-address "$DEPLOYER" --nonce "$((NONCE + 2))" | awk '{print $NF}')"
  note "planned if governance is deployed now (deployer nonce $NONCE): SableMultisig $PLANNED_MULTISIG, SableGovernor $PLANNED_GOVERNOR"
  summary "- planned if governance is deployed now (deployer nonce $NONCE): SableMultisig \`$PLANNED_MULTISIG\`, SableGovernor \`$PLANNED_GOVERNOR\`"
fi
is_addr "$FEE_RECIPIENT" || fail "FEE_RECIPIENT is not an address"
[[ "$(lower "$FEE_RECIPIENT")" != "$(lower "$DEPLOYER")" ]] || fail "FEE_RECIPIENT may not be the deployer"

# ------------------------------------------------------------------ stages
script_of() {
  case "$1" in
  governance) echo DeployGovernance ;;
  stage1) echo DeployStage1 ;;
  stage2) echo DeployStage2 ;;
  stage3) echo DeployStage3 ;;
  esac
}
prev_of() {
  case "$1" in
  governance) echo "" ;;
  stage1) echo governance ;;
  stage2) echo stage1 ;;
  stage3) echo stage2 ;;
  esac
}

# Prints the names of required inputs that are missing for a stage (empty = ready).
missing_inputs() {
  local names=()
  case "$1" in
  governance) names=(MULTISIG_OWNERS MULTISIG_THRESHOLD GUARDIAN_ROOT) ;;
  stage1) names=() ;;
  stage2) names=(BTC_NETWORK BTC_CHECKPOINT_HEADER BTC_CHECKPOINT_HEIGHT BTC_CHECKPOINT_CHAINWORK BTC_PRIOR_TIMESTAMPS
    CUSTODY_XPUBS BRIDGE_OPERATOR RESERVES_ATTESTER PAUSE_GUARDIANS SATS_NAME SATS_SYMBOL
    BRIDGE_MIN_CONF BRIDGE_MIN_DEPOSIT_SATS BRIDGE_PER_DEPOSIT_CAP_SATS BRIDGE_MINT_LIMIT_24H_SATS
    BRIDGE_GLOBAL_SUPPLY_CAP_SATS BRIDGE_MIN_WITHDRAWAL_SATS BRIDGE_PAYOUT_SLA_SEC BRIDGE_PAUSE_EXPIRY_SEC
    RESERVES_MAX_ATTESTATION_AGE_SEC) ;;
  stage3) names=(SEQUENCER_FEED MIN_EXECUTION_FEE LP_NAME LP_SYMBOL FEE_RECIPIENT) ;;
  esac
  local out=()
  for n in "${names[@]}"; do [[ -n "${!n:-}" ]] || out+=("$n"); done
  echo "${out[*]}"
}

# Code at every contract of an already-recorded stage file.
check_recorded() {
  local file="$1" addr name
  while IFS=$'\t' read -r name addr; do
    [[ "$(cast code "$addr" --rpc-url "$RPC")" != 0x ]] || fail "$file records $name at $addr but there is no code on chain $CHAIN_ID"
  done < <(jq -r '.contracts | to_entries[] | [.key, .value] | @tsv' "$file")
}

# Uses up stage 2's planned nonce slots (7..11) with zero-value self-transfers, so stage 3 starts at its planned
# nonce. Refuses unless the deployer is exactly at a stage 2 slot (stage 1 done, nothing else sent since).
burn_stage2_slots() {
  local gf="$DEP_DIR/$CHAIN_ID.governance.json" base first last nonce
  base="$(jq -r '.plan.baseNonce' "$gf")"
  [[ "$(lower "$(jq -r '.plan.deployer' "$gf")")" == "$(lower "$DEPLOYER")" ]] || fail "deployer is not the plan's deployer"
  first=$((base + 7))
  last=$((base + 12))
  nonce="$(cast nonce "$DEPLOYER" --rpc-url "$RPC")"
  if ((nonce == last)); then
    note "stage 2 nonce slots already used up (nonce $nonce)"
    return 0
  fi
  ((nonce >= first && nonce < last)) || fail "deployer nonce $nonce is outside stage 2's slots ($first..$((last - 1)))"
  note "using up stage 2 nonce slots $nonce..$((last - 1)) with zero-value self-transfers"
  summary "- stage 2 nonce slots $nonce..$((last - 1)) used up (PERPS_COLLATERAL=$PERPS_COLLATERAL)"
  while ((nonce < last)); do
    cast send "$DEPLOYER" --value 0 --nonce "$nonce" --private-key "$DEPLOYER_PRIVATE_KEY" --rpc-url "$RPC" >/dev/null ||
      fail "self-transfer at nonce $nonce failed"
    nonce=$((nonce + 1))
  done
  [[ "$(cast nonce "$DEPLOYER" --rpc-url "$RPC")" == "$last" ]] || fail "deployer nonce did not reach $last"
}

DEPLOYED_NOW=()
STOP=0
run_stage() {
  local stage="$1" script file prev missing
  script="$(script_of "$stage")"
  file="$DEP_DIR/$CHAIN_ID.$stage.json"
  if [[ -f "$file" ]]; then
    if [[ "$STEPS" == all ]]; then
      check_recorded "$file"
      note "$stage already deployed ($file); skipped"
      summary "- $stage: already deployed (recorded in \`deployments/$CHAIN_ID.$stage.json\`), skipped"
      return 0
    fi
    fail "$stage is already recorded in deployments/$CHAIN_ID.$stage.json; refusing to deploy it twice"
  fi
  prev="$(prev_of "$stage")"
  if [[ "$stage" == stage3 && -n "${PERPS_COLLATERAL:-}" ]]; then
    is_addr "$PERPS_COLLATERAL" || fail "PERPS_COLLATERAL is not an address"
    [[ ! -f "$DEP_DIR/$CHAIN_ID.stage2.json" ]] || fail "PERPS_COLLATERAL is set but stage 2 is deployed: use SableSats"
    prev=stage1
  fi
  if [[ -n "$prev" && ! -f "$DEP_DIR/$CHAIN_ID.$prev.json" ]]; then
    fail "$stage needs $prev first: deployments/$CHAIN_ID.$prev.json not found (run the workflow from the branch the previous deploy created, or after merging it)"
  fi
  missing="$(missing_inputs "$stage")"
  if [[ -n "$missing" ]]; then
    if [[ "$STEPS" == all && "$stage" != governance ]]; then
      note "$stage not deployed: inputs missing: $missing (see docs/deploy.md)"
      summary "- $stage: **not deployed**, inputs missing: \`$missing\`"
      STOP=1
      return 0
    fi
    fail "$stage refused: inputs missing: $missing (see docs/deploy.md)"
  fi

  if [[ "$stage" == governance ]]; then unset GOVERNANCE_FILE; else export GOVERNANCE_FILE="$DEPLOYMENTS_DIR/$CHAIN_ID.governance.json"; fi

  if [[ "$stage" == stage3 && -n "${PERPS_COLLATERAL:-}" ]]; then burn_stage2_slots; fi

  echo "== $stage: simulate $script (no broadcast)"
  rm -f "$DEP_DIR/.sim/$CHAIN_ID.$stage.json"
  (cd "$CONTRACTS" && DEPLOYMENTS_OUT_DIR="$SIM_DIR" forge script "script/$script.s.sol" "${FORGE_FLAGS[@]}" \
    --rpc-url "$RPC" --private-key "$DEPLOYER_PRIVATE_KEY") || fail "$stage simulation failed; nothing was broadcast"
  [[ -f "$DEP_DIR/.sim/$CHAIN_ID.$stage.json" ]] || fail "$stage simulation wrote no stage file"

  local dry="$CONTRACTS/broadcast/$script.s.sol/$CHAIN_ID/dry-run/run-latest.json" gas price need margin bal
  [[ -f "$dry" ]] || fail "no dry-run file at $dry"
  gas="$(node -e 'const t=require(process.argv[1]).transactions;let s=0n;for(const x of t){if(!x.transaction.gas)throw new Error("tx without gas estimate");s+=BigInt(x.transaction.gas)}console.log(s.toString())' "$dry")"
  price="$(cast gas-price --rpc-url "$RPC")"
  margin="${DEPLOY_GAS_PRICE_MARGIN_PCT:-0}"
  need="$(node -e 'console.log((BigInt(process.argv[1])*BigInt(process.argv[2])*(100n+BigInt(process.argv[3]))/100n).toString())' "$gas" "$price" "$margin")"
  bal="$(cast balance "$DEPLOYER" --rpc-url "$RPC")"
  echo "$stage: $(jq '.transactions | length' "$dry") transactions, simulated gas $gas, gas price $price wei, need $need wei (margin $margin%), balance $bal wei"
  bigint_ge "$bal" "$need" || fail "deployer balance $bal wei < $need wei needed for $stage; fund $DEPLOYER and re-run"
  summary "- $stage: simulated $(jq '.transactions | length' "$dry") txs, gas $gas, need $need wei, balance $bal wei"

  echo "== $stage: broadcast $script (--slow)"
  (cd "$CONTRACTS" && forge script "script/$script.s.sol" "${FORGE_FLAGS[@]}" \
    --rpc-url "$RPC" --private-key "$DEPLOYER_PRIVATE_KEY" --broadcast --slow) || fail "$stage broadcast failed (see the broadcast artifact for what was sent)"
  [[ -f "$file" ]] || fail "$stage broadcast wrote no stage file"
  check_recorded "$file"
  DEPLOYED_NOW+=("$stage")
  summary "- $stage: **deployed** ($(jq -c '.contracts' "$file"))"
}

# ------------------------------------------------------------------ record and verify
# Merges the stage files into deployments/<chainId>.json, fills deploy tx hashes and blocks from this run's
# broadcast receipts (keeping those recorded by earlier runs), compares on-chain code with the build and reads
# the admin wiring back.
finalize() {
  echo "== assemble deployments/$CHAIN_ID.json"
  node "$ROOT/scripts/deploy/assemble-deployments.mjs" --chain "$CHAIN_ID" --dir "$DEP_DIR"
  local broadcasts=() stage
  for stage in "${DEPLOYED_NOW[@]}"; do
    broadcasts+=(--broadcast "$CONTRACTS/broadcast/$(script_of "$stage").s.sol/$CHAIN_ID/run-latest.json")
  done
  echo "== build hashes + deploy receipts"
  (cd "$CONTRACTS" && forge build "${FORGE_FLAGS[@]}" --ast >/dev/null)
  local hashes_out="${BUILD_HASHES_OUT:-$ROOT/docs/build-hashes/$CHAIN_ID.json}"
  mkdir -p "$(dirname "$hashes_out")"
  node "$ROOT/scripts/build-hashes.mjs" --rpc "$RPC" --deployment "$DEP_DIR/$CHAIN_ID.json" \
    --out "$hashes_out" --update-deployment "${broadcasts[@]}"
  node "$ROOT/scripts/deploy/assemble-deployments.mjs" --chain "$CHAIN_ID" --dir "$DEP_DIR" --check
  echo "== admin wiring"
  RPC="$RPC" EXPECTED_FEE_RECIPIENT="$FEE_RECIPIENT" bash "$ROOT/scripts/deploy/verify-wiring.sh" "$DEP_DIR/$CHAIN_ID.json"
}

# If a later stage fails after earlier ones were broadcast in this run, still record what is on chain (their
# receipts exist only in this run's broadcast files), then keep the failure exit code.
FINALIZED=0
on_exit() {
  local rc=$?
  if [[ $rc != 0 && $FINALIZED == 0 && ${#DEPLOYED_NOW[@]} -gt 0 ]]; then
    echo "::warning::failed after deploying: ${DEPLOYED_NOW[*]}; recording those stages before exiting"
    (finalize) || echo "::error::recording the deployed stages failed too; see the broadcast artifact"
  fi
  exit "$rc"
}
trap on_exit EXIT

if [[ "$STEPS" == all ]]; then ORDER=(governance stage1 stage2 stage3); else ORDER=("$STEPS"); fi
for s in "${ORDER[@]}"; do
  run_stage "$s"
  if [[ $STOP == 1 ]]; then break; fi
done

if [[ ! -f "$DEP_DIR/$CHAIN_ID.governance.json" ]]; then
  note "nothing deployed on chain $CHAIN_ID yet"
  exit 0
fi
FINALIZED=1
finalize
summary "- deployments file: \`deployments${SUB:+/$SUB}/$CHAIN_ID.json\` (complete, wiring verified)"
echo "deployed this run: ${DEPLOYED_NOW[*]:-none}"
