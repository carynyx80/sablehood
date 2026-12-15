#!/usr/bin/env bash
# Reads the admin wiring of a deployment back from the chain with cast and compares it with the canonical
# deployments/<chainId>.json (scripts/deploy/assemble-deployments.mjs). Exit 1 on any difference.
#
#   RPC=<url> [EXPECTED_FEE_RECIPIENT=0x...] scripts/deploy/verify-wiring.sh deployments/<chainId>.json
#
# Checks (for whatever stages the file contains):
#   - code at every contract address;
#   - SableMultisig owners/threshold; SableGovernor multisig, verifier, guardian root, vault, delays, every
#     allowlist entry (and only those: length = entries + setDelays), bridge unpause in the short delay class;
#   - SableVerifierRouter admin = governor, no pending admin; SableVault owner = multisig, verifier = WotsVerifier;
#   - DepositRegistry / ReserveLedger / SableBridge governor; SableSats bridge;
#   - SableRiskConfig / SableOracle / FeeCollector governor; FeeCollector recipient = the expected fee recipient,
#     and the fee recipient holds no admin role (not governor, multisig, a multisig owner, router admin, vault
#     owner, deployer, bridge operator, reserves attester or pause guardian).
set -euo pipefail
FILE="${1:?usage: verify-wiring.sh deployments/<chainId>.json}"
: "${RPC:?RPC is required}"
command -v jq >/dev/null || { echo "jq is required" >&2; exit 2; }

ERRORS=0
lower() { tr '[:upper:]' '[:lower:]' <<<"$1"; }
ok() { echo "ok    $*"; }
bad() {
  echo "FAIL  $*" >&2
  ERRORS=$((ERRORS + 1))
}
j() { jq -r "$1 // empty" "$FILE"; }
addr() { j ".contracts.$1.address"; }
call() { cast call "$1" "$2" "${@:3}" --rpc-url "$RPC"; }
# strips cast's " [1e5]" style annotations
num() { awk '{print $1}' <<<"$1"; }
eq_addr() { # label actual expected
  if [[ "$(lower "$2")" == "$(lower "$3")" ]]; then ok "$1 = $3"; else bad "$1 = $2, expected $3"; fi
}
eq() {
  if [[ "$2" == "$3" ]]; then ok "$1 = $3"; else bad "$1 = $2, expected $3"; fi
}

CHAIN="$(j .chainId)"
GOT="$(cast chain-id --rpc-url "$RPC")"
eq "eth_chainId" "$GOT" "$CHAIN"

# ------------------------------------------------------------------ code everywhere
while IFS=$'\t' read -r name a; do
  if [[ "$(cast code "$a" --rpc-url "$RPC")" == 0x ]]; then bad "$name at $a has no code"; else ok "$name has code at $a"; fi
done < <(jq -r '.contracts | to_entries[] | [.key, .value.address] | @tsv' "$FILE")

# ------------------------------------------------------------------ governance
MS="$(addr SableMultisig)"
GOV="$(addr SableGovernor)"
WOTS="$(addr WotsVerifier)"
eq "SableMultisig.threshold" "$(num "$(call "$MS" "threshold()(uint256)")")" "$(j .roles.multisigThreshold)"
OWNERS_CHAIN="$(call "$MS" "getOwners()(address[])" | tr -d '[] ' | tr ',' '\n' | tr '[:upper:]' '[:lower:]')"
OWNERS_FILE="$(jq -r '.roles.multisigOwners[]' "$FILE" | tr '[:upper:]' '[:lower:]')"
eq "SableMultisig.getOwners" "$(echo "$OWNERS_CHAIN" | paste -sd,)" "$(echo "$OWNERS_FILE" | paste -sd,)"
eq_addr "SableGovernor.multisig" "$(call "$GOV" "multisig()(address)")" "$MS"
eq_addr "SableGovernor.verifier" "$(call "$GOV" "verifier()(address)")" "$WOTS"
eq "SableGovernor.guardianRoot" "$(call "$GOV" "guardianRoot()(bytes32)")" "$(j .roles.guardianRoot)"
eq_addr "SableGovernor.vault" "$(call "$GOV" "vault()(address)")" "$(j .plan.predicted.SableVault)"
eq "SableGovernor.standardDelay" "$(num "$(call "$GOV" "standardDelay()(uint64)")")" "$(j .roles.governorStandardDelaySec)"
eq "SableGovernor.bridgeUnpauseDelay" "$(num "$(call "$GOV" "bridgeUnpauseDelay()(uint64)")")" "$(j .roles.governorBridgeUnpauseDelaySec)"
N_ALLOW="$(jq '.governorAllowlist | length' "$FILE")"
eq "SableGovernor.allowlistLength" "$(num "$(call "$GOV" "allowlistLength()(uint256)")")" "$((N_ALLOW + 1))"
while IFS=$'\t' read -r target sel cls; do
  if [[ "$(call "$GOV" "isAllowed(address,bytes4)(bool)" "$target" "$sel")" != true ]]; then
    bad "allowlist entry $target $sel missing"
    continue
  fi
  want="$(j .roles.governorStandardDelaySec)"
  if [[ "$cls" == 1 ]]; then want="$(j .roles.governorBridgeUnpauseDelaySec)"; fi
  eq "SableGovernor.delayFor($target,$sel)" "$(num "$(call "$GOV" "delayFor(address,bytes4)(uint64)" "$target" "$sel")")" "$want"
done < <(jq -r '.governorAllowlist[] | [.target, .selector, (.delayClass|tostring)] | @tsv' "$FILE")
VAULT_PLANNED="$(j .plan.predicted.SableVault)"
if jq -e --arg v "$(lower "$VAULT_PLANNED")" '[.governorAllowlist[].target | ascii_downcase] | index($v)' "$FILE" >/dev/null; then
  bad "SableVault is an allowlist target"
else
  ok "SableVault is not an allowlist target"
fi
eq "WotsVerifier.LEAVES" "$(num "$(call "$WOTS" "LEAVES()(uint32)")")" 1024

# ------------------------------------------------------------------ stage 1
if [[ -n "$(addr SableVault)" ]]; then
  ROUTER="$(addr SableVerifierRouter)"
  VAULT="$(addr SableVault)"
  eq_addr "SableVerifierRouter.admin" "$(call "$ROUTER" "admin()(address)")" "$GOV"
  eq_addr "SableVerifierRouter.pendingAdmin" "$(call "$ROUTER" "pendingAdmin()(address)")" 0x0000000000000000000000000000000000000000
  eq_addr "SableVerifierRouter.verifiers(1)" "$(call "$ROUTER" "verifiers(uint8)(address)" 1)" "$(addr EcdsaVerifier)"
  eq_addr "SableVerifierRouter.verifiers(2)" "$(call "$ROUTER" "verifiers(uint8)(address)" 2)" "$WOTS"
  eq_addr "SableVault.owner" "$(call "$VAULT" "owner()(address)")" "$MS"
  eq_addr "SableVault.verifier" "$(call "$VAULT" "verifier()(address)")" "$WOTS"
fi

# ------------------------------------------------------------------ stage 2
if [[ -n "$(addr SableBridge)" ]]; then
  BRIDGE="$(addr SableBridge)"
  eq_addr "DepositRegistry.GOVERNOR" "$(call "$(addr DepositRegistry)" "GOVERNOR()(address)")" "$GOV"
  eq_addr "DepositRegistry.operator" "$(call "$(addr DepositRegistry)" "operator()(address)")" "$(j .roles.bridgeOperator)"
  eq_addr "ReserveLedger.GOVERNOR" "$(call "$(addr ReserveLedger)" "GOVERNOR()(address)")" "$GOV"
  eq_addr "ReserveLedger.attester" "$(call "$(addr ReserveLedger)" "attester()(address)")" "$(j .roles.reservesAttester)"
  eq_addr "ReserveLedger.BRIDGE" "$(call "$(addr ReserveLedger)" "BRIDGE()(address)")" "$BRIDGE"
  eq_addr "SableBridge.GOVERNOR" "$(call "$BRIDGE" "GOVERNOR()(address)")" "$GOV"
  eq_addr "SableSats.BRIDGE" "$(call "$(addr SableSats)" "BRIDGE()(address)")" "$BRIDGE"
  eq "SableSats.decimals" "$(num "$(call "$(addr SableSats)" "decimals()(uint8)")")" 0
  while read -r g; do
    eq "SableBridge.isPauseGuardian($g)" "$(call "$BRIDGE" "isPauseGuardian(address)(bool)" "$g")" true
  done < <(jq -r '.roles.pauseGuardians[]' "$FILE")
fi

# ------------------------------------------------------------------ stage 3
if [[ -n "$(addr FeeCollector)" ]]; then
  FC="$(addr FeeCollector)"
  RECIPIENT="$(call "$FC" "recipient()(address)")"
  eq_addr "SableRiskConfig.governor" "$(call "$(addr SableRiskConfig)" "governor()(address)")" "$GOV"
  eq_addr "SableOracle.governor" "$(call "$(addr SableOracle)" "governor()(address)")" "$GOV"
  eq_addr "FeeCollector.governor" "$(call "$FC" "governor()(address)")" "$GOV"
  eq_addr "FeeCollector.recipient" "$RECIPIENT" "$(j .roles.feeRecipient)"
  if [[ -n "${EXPECTED_FEE_RECIPIENT:-}" ]]; then eq_addr "FeeCollector.recipient (env file)" "$RECIPIENT" "$EXPECTED_FEE_RECIPIENT"; fi
  eq_addr "SablePool.perps" "$(call "$(addr SablePool)" "perps()(address)")" "$(addr SablePerps)"
  eq_addr "SablePerps.sats" "$(call "$(addr SablePerps)" "sats()(address)")" "$(j .perps.collateral)"
  eq_addr "SablePool.asset" "$(call "$(addr SablePool)" "asset()(address)")" "$(j .perps.collateral)"
  if [[ -n "$(addr SableSats)" ]]; then eq_addr "perps collateral is SableSats" "$(j .perps.collateral)" "$(addr SableSats)"; fi
  r="$(lower "$RECIPIENT")"
  before=$ERRORS
  for role in deployer multisig governor routerAdmin vaultOwner bridgeOperator reservesAttester; do
    v="$(lower "$(j ".roles.$role")")"
    if [[ -n "$v" && "$v" == "$r" ]]; then bad "fee recipient is also $role"; fi
  done
  if [[ "$(call "$MS" "isOwner(address)(bool)" "$RECIPIENT")" == true ]]; then bad "fee recipient is a multisig owner"; fi
  if [[ -n "$(addr SableBridge)" && "$(call "$(addr SableBridge)" "isPauseGuardian(address)(bool)" "$RECIPIENT")" == true ]]; then
    bad "fee recipient is a pause guardian"
  fi
  if [[ $ERRORS == "$before" ]]; then ok "fee recipient $RECIPIENT holds no admin role"; fi
fi

if [[ $ERRORS -gt 0 ]]; then
  echo "$ERRORS wiring check(s) failed" >&2
  exit 1
fi
echo "wiring verified: $FILE"
