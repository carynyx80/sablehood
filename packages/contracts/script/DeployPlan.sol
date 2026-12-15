// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script} from "forge-std/Script.sol";

/// @notice The deterministic deployment plan shared by DeployGovernance, DeployStage1, DeployStage2 and DeployStage3.
///
/// Why a plan: every governed contract (SableRiskConfig, SableOracle, FeeCollector, SableBridge, ReserveLedger,
/// DepositRegistry, SableVerifierRouter) stores its governor/admin as an immutable, and SableGovernor's
/// (target, selector) allowlist is fixed in its constructor. Neither side can be set later, so the governor is
/// deployed first with an allowlist of the addresses the later stages WILL have. Those addresses are CREATE
/// addresses of one deployer at fixed nonces: `computeCreateAddress(deployer, baseNonce + slot)`.
///
/// Each later stage refuses to broadcast unless the deployer is the plan's deployer and its nonce is exactly the
/// stage's first slot, and checks every created address against the plan afterwards. Consequence: the deployer
/// key must send NO other transaction between stages (not even a transfer); if it does, the later stages refuse
/// and governance has to be deployed again from a fresh deployer.
///
///   slot  0  SableMultisig            (governance)
///   slot  1  WotsVerifier             (governance; the governor's constructor reads LEAVES() from it)
///   slot  2  SableGovernor            (governance)
///   slot  3  EcdsaVerifier            (stage 1)
///   slot  4  SableVerifierRouter      (stage 1, admin = SableGovernor)
///   slot  5  SableVault               (stage 1, owner = SableMultisig)
///   slot  6  SableKeys                (stage 1)
///   slot  7  BtcHeaderRelay           (stage 2; BtcHeaderRelayMainnet on a Bitcoin-mainnet deployment)
///   slot  8  DepositRegistry          (stage 2)
///   slot  9  ReserveLedger            (stage 2)
///   slot 10  SableSats                (stage 2)
///   slot 11  SableBridge              (stage 2)
///   slot 12  SableRiskConfig          (stage 3)
///   slot 13  SableOracle              (stage 3)
///   slot 14  SablePool                (stage 3)
///   slot 15  FeeCollector             (stage 3, recipient = FEE_RECIPIENT)
///   slot 16  SablePerpsCalc           (stage 3)
///   slot 17  SablePerps               (stage 3)
///   slot 18  (SablePool.setPerps call: a transaction, no contract)
///   slot 19  SablePerpsViews          (stage 3)
abstract contract DeployPlan is Script {
    uint256 internal constant SLOT_MULTISIG = 0;
    uint256 internal constant SLOT_WOTS = 1;
    uint256 internal constant SLOT_GOVERNOR = 2;
    uint256 internal constant SLOT_ECDSA = 3;
    uint256 internal constant SLOT_ROUTER = 4;
    uint256 internal constant SLOT_VAULT = 5;
    uint256 internal constant SLOT_KEYS = 6;
    uint256 internal constant SLOT_RELAY = 7;
    uint256 internal constant SLOT_REGISTRY = 8;
    uint256 internal constant SLOT_LEDGER = 9;
    uint256 internal constant SLOT_SATS = 10;
    uint256 internal constant SLOT_BRIDGE = 11;
    uint256 internal constant SLOT_RISK = 12;
    uint256 internal constant SLOT_ORACLE = 13;
    uint256 internal constant SLOT_POOL = 14;
    uint256 internal constant SLOT_FEE_COLLECTOR = 15;
    uint256 internal constant SLOT_CALC = 16;
    uint256 internal constant SLOT_PERPS = 17;
    uint256 internal constant SLOT_PERPS_WIRING = 18;
    uint256 internal constant SLOT_VIEWS = 19;
    uint256 internal constant SLOT_COUNT = 20;

    /// The governance deployment every later stage builds on.
    struct Plan {
        address deployer;
        uint256 baseNonce;
        address multisig;
        address wotsVerifier;
        address governor;
    }

    error OffPlanDeployer(address broadcaster, address planned);
    error OffPlanNonce(uint256 nonce, uint256 planned);
    error OffPlanAddress(string name, address actual, address planned);
    error PlanFile(string why, string path);

    /// Address the contract in `slot` has (or will have) under plan `p`.
    function planned(Plan memory p, uint256 slot) internal pure returns (address) {
        return computeCreateAddress(p.deployer, p.baseNonce + slot);
    }

    /// Contract name (as used in deployments/<chainId>.json) of a slot; empty for the setPerps call slot.
    function slotName(uint256 slot) internal pure returns (string memory) {
        string[20] memory n = [
            "SableMultisig",
            "WotsVerifier",
            "SableGovernor",
            "EcdsaVerifier",
            "SableVerifierRouter",
            "SableVault",
            "SableKeys",
            "BtcHeaderRelay",
            "DepositRegistry",
            "ReserveLedger",
            "SableSats",
            "SableBridge",
            "SableRiskConfig",
            "SableOracle",
            "SablePool",
            "FeeCollector",
            "SablePerpsCalc",
            "SablePerps",
            "",
            "SablePerpsViews"
        ];
        return n[slot];
    }

    // ------------------------------------------------------------------ files

    /// Directory the stage files are read from (default `../../deployments`, relative to packages/contracts).
    function deploymentsDir() internal view returns (string memory) {
        return vm.envOr("DEPLOYMENTS_DIR", string("../../deployments"));
    }

    /// Directory stage files are written to. The deploy pipeline points it at a scratch directory for the
    /// simulation pass, so a simulated (not broadcast) stage never leaves a stage file behind.
    function deploymentsOutDir() internal view returns (string memory) {
        return vm.envOr("DEPLOYMENTS_OUT_DIR", deploymentsDir());
    }

    /// `<dir>/<chainId>.<stage>.json`
    function stageFile(string memory dir, string memory stage) internal view returns (string memory) {
        return string.concat(dir, "/", vm.toString(block.chainid), ".", stage, ".json");
    }

    /// Reads the plan from a governance file written by DeployGovernance and checks it against this chain.
    function readPlan(string memory path) public returns (Plan memory p) {
        if (!vm.isFile(path)) revert PlanFile("governance file not found (run DeployGovernance first)", path);
        string memory j = vm.readFile(path);
        if (vm.parseJsonUint(j, ".chainId") != block.chainid) {
            revert PlanFile("governance file is for another chain", path);
        }
        p.deployer = vm.parseJsonAddress(j, ".plan.deployer");
        p.baseNonce = vm.parseJsonUint(j, ".plan.baseNonce");
        p.multisig = vm.parseJsonAddress(j, ".contracts.SableMultisig");
        p.wotsVerifier = vm.parseJsonAddress(j, ".contracts.WotsVerifier");
        p.governor = vm.parseJsonAddress(j, ".contracts.SableGovernor");
        if (
            p.multisig != planned(p, SLOT_MULTISIG) || p.wotsVerifier != planned(p, SLOT_WOTS)
                || p.governor != planned(p, SLOT_GOVERNOR)
        ) revert PlanFile("governance addresses do not match the recorded deployer and base nonce", path);
        if (p.multisig.code.length == 0 || p.wotsVerifier.code.length == 0 || p.governor.code.length == 0) {
            revert PlanFile("governance contracts have no code on this chain", path);
        }
    }

    // ------------------------------------------------------------------ broadcast guards

    /// Starts broadcasting and refuses unless the broadcaster is the plan's deployer at nonce baseNonce + firstSlot.
    /// Reverting here, before any `new`, means the simulation fails and nothing is ever broadcast.
    function beginPlanned(Plan memory p, uint256 firstSlot) internal returns (address broadcaster) {
        vm.startBroadcast();
        (, broadcaster,) = vm.readCallers();
        if (broadcaster != p.deployer) revert OffPlanDeployer(broadcaster, p.deployer);
        uint256 n = vm.getNonce(broadcaster);
        if (n != p.baseNonce + firstSlot) revert OffPlanNonce(n, p.baseNonce + firstSlot);
    }

    function requirePlanned(Plan memory p, uint256 slot, address actual) internal pure {
        address want = planned(p, slot);
        if (actual != want) revert OffPlanAddress(slotName(slot), actual, want);
    }

    /// Writes the compiler block every stage file carries (mirrors foundry.toml's default profile).
    function serializeCompiler() internal returns (string memory) {
        string memory s = "compiler";
        vm.serializeString(s, "solc", "0.8.26");
        vm.serializeBool(s, "optimizer", true);
        vm.serializeUint(s, "optimizerRuns", 10_000);
        vm.serializeBool(s, "viaIR", false);
        return vm.serializeString(s, "evmVersion", "cancun");
    }
}
