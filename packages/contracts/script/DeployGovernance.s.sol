// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {console2} from "forge-std/Script.sol";
import {DeployPlan} from "./DeployPlan.sol";
import {SableMultisig} from "../src/gov/SableMultisig.sol";
import {SableGovernor} from "../src/gov/SableGovernor.sol";
import {WotsVerifier} from "../src/core/WotsVerifier.sol";
import {IWotsVerifier} from "../src/interfaces/IWotsVerifier.sol";
import {SableVerifierRouter} from "../src/core/SableVerifierRouter.sol";
import {DepositRegistry} from "../src/bridge/DepositRegistry.sol";
import {ReserveLedger} from "../src/bridge/ReserveLedger.sol";
import {SableBridge} from "../src/bridge/SableBridge.sol";
import {SableRiskConfig} from "../src/perps/SableRiskConfig.sol";
import {SableOracle} from "../src/perps/SableOracle.sol";
import {FeeCollector} from "../src/perps/FeeCollector.sol";

/// Governance deployment (docs/governance.md), the first step of the planned pipeline (see DeployPlan):
///   SableMultisig(MULTISIG_OWNERS, MULTISIG_THRESHOLD) -> WotsVerifier
///   -> SableGovernor(multisig, WotsVerifier, GUARDIAN_ROOT, vault = planned SableVault, delays, allowlist)
///
/// The allowlist is fixed forever at this point. It names the planned addresses of the governed stage 1-3
/// contracts (docs/governance.md table, spec section 8):
///   SableVerifierRouter  setVerifier, transferAdmin                 (router admin = governor)
///   DepositRegistry      setOperator
///   ReserveLedger        addReserveScript, setAttester, setMaxAttestationAge
///   SableBridge          setParams, setPauseGuardian, renewPause; unpause (bridge-unpause delay class)
///   SableRiskConfig      addMarket, setMarketParams, setOracleConfig, setCloseOnly, setGlobalParam
///   SableOracle          setCalendar, setHoliday, clearCircuitBreaker, confirmCorporateAction
///   FeeCollector         setRecipient
///   SableGovernor        setDelays (added by the governor's constructor itself)
/// Nothing touching SableVault, token balances or minting is on it (the vault has no admin; SableSats mints only
/// through the bridge's proofs; SablePool and SablePerps have no admin).
///
/// Required env: MULTISIG_OWNERS (comma-separated addresses), MULTISIG_THRESHOLD, GUARDIAN_ROOT (bytes32: the
/// PUBLIC root of the guardian WOTS+ tree; the guardian mnemonic never goes into any env).
/// Optional env: GOV_STANDARD_DELAY_SEC ([DEFAULT] 172800 = 48 h), GOV_BRIDGE_UNPAUSE_DELAY_SEC ([DEFAULT] 86400 =
/// 24 h), FEE_RECIPIENT (checked not to be a multisig owner), GIT_COMMIT, DEPLOYMENTS_DIR / DEPLOYMENTS_OUT_DIR.
/// Output: <DEPLOYMENTS_OUT_DIR>/<chainId>.governance.json (plan, addresses, predicted addresses, allowlist).
///
/// Refusals: threshold outside [1, owners]; duplicate or zero owners; on chain 4663 (Robinhood Chain mainnet) a
/// threshold below 2 or the deployer as an owner; FEE_RECIPIENT among the owners; a zero guardian root.
///
///   forge script script/DeployGovernance.s.sol --rpc-url $RPC --private-key $KEY [--broadcast --slow]
contract DeployGovernance is DeployPlan {
    uint256 internal constant ROBINHOOD_MAINNET = 4663;

    struct Config {
        address[] owners;
        uint256 threshold;
        bytes32 guardianRoot;
        uint64 standardDelay;
        uint64 bridgeUnpauseDelay;
        address feeRecipient; // optional: zero = not checked here (DeployStage3 checks it again)
    }

    struct Deployed {
        Plan plan;
        address[] owners; // sorted, as stored by the multisig
        SableGovernor.AllowEntry[] allowlist;
    }

    error BadConfig(string why);

    function run() external returns (Deployed memory d) {
        Config memory cfg = readConfig();
        d = deploy(cfg);
        write(cfg, d, stageFile(deploymentsOutDir(), "governance"));
    }

    function readConfig() public view returns (Config memory cfg) {
        cfg.owners = vm.envAddress("MULTISIG_OWNERS", ",");
        cfg.threshold = vm.envUint("MULTISIG_THRESHOLD");
        cfg.guardianRoot = vm.envBytes32("GUARDIAN_ROOT");
        cfg.standardDelay = _u64(vm.envOr("GOV_STANDARD_DELAY_SEC", uint256(48 hours)));
        cfg.bridgeUnpauseDelay = _u64(vm.envOr("GOV_BRIDGE_UNPAUSE_DELAY_SEC", uint256(24 hours)));
        cfg.feeRecipient = vm.envOr("FEE_RECIPIENT", address(0));
    }

    /// Validates everything first (nothing is broadcast if any input is refused), then deploys.
    function deploy(Config memory cfg) public returns (Deployed memory d) {
        d.owners = sortedOwners(cfg.owners);
        _validate(cfg, d.owners);

        vm.startBroadcast();
        (, address broadcaster,) = vm.readCallers();
        if (block.chainid == ROBINHOOD_MAINNET) {
            for (uint256 i = 0; i < d.owners.length; ++i) {
                if (d.owners[i] == broadcaster) {
                    revert BadConfig("the deployer key may not be a multisig owner on mainnet");
                }
            }
        }
        d.plan.deployer = broadcaster;
        d.plan.baseNonce = vm.getNonce(broadcaster);
        d.allowlist = allowlist(d.plan);

        SableMultisig ms = new SableMultisig(d.owners, cfg.threshold);
        WotsVerifier wots = new WotsVerifier();
        SableGovernor gov = new SableGovernor(
            address(ms),
            IWotsVerifier(address(wots)),
            cfg.guardianRoot,
            planned(d.plan, SLOT_VAULT),
            cfg.standardDelay,
            cfg.bridgeUnpauseDelay,
            d.allowlist
        );
        vm.stopBroadcast();

        d.plan.multisig = address(ms);
        d.plan.wotsVerifier = address(wots);
        d.plan.governor = address(gov);
        requirePlanned(d.plan, SLOT_MULTISIG, address(ms));
        requirePlanned(d.plan, SLOT_WOTS, address(wots));
        requirePlanned(d.plan, SLOT_GOVERNOR, address(gov));
        check(cfg, d);
    }

    /// The fixed (target, selector, delayClass) allowlist for plan `p` (see the contract notes).
    function allowlist(Plan memory p) public pure returns (SableGovernor.AllowEntry[] memory e) {
        uint8 std = 0; // SableGovernor.CLASS_STANDARD
        uint8 unpauseClass = 1; // SableGovernor.CLASS_BRIDGE_UNPAUSE
        address router = planned(p, SLOT_ROUTER);
        address registry = planned(p, SLOT_REGISTRY);
        address ledger = planned(p, SLOT_LEDGER);
        address bridge = planned(p, SLOT_BRIDGE);
        address risk = planned(p, SLOT_RISK);
        address oracle = planned(p, SLOT_ORACLE);
        address fees = planned(p, SLOT_FEE_COLLECTOR);
        e = new SableGovernor.AllowEntry[](20);
        e[0] = SableGovernor.AllowEntry(router, SableVerifierRouter.setVerifier.selector, std);
        e[1] = SableGovernor.AllowEntry(router, SableVerifierRouter.transferAdmin.selector, std);
        e[2] = SableGovernor.AllowEntry(registry, DepositRegistry.setOperator.selector, std);
        e[3] = SableGovernor.AllowEntry(ledger, ReserveLedger.addReserveScript.selector, std);
        e[4] = SableGovernor.AllowEntry(ledger, ReserveLedger.setAttester.selector, std);
        e[5] = SableGovernor.AllowEntry(ledger, ReserveLedger.setMaxAttestationAge.selector, std);
        e[6] = SableGovernor.AllowEntry(bridge, SableBridge.setParams.selector, std);
        e[7] = SableGovernor.AllowEntry(bridge, SableBridge.setPauseGuardian.selector, std);
        e[8] = SableGovernor.AllowEntry(bridge, SableBridge.renewPause.selector, std);
        e[9] = SableGovernor.AllowEntry(bridge, SableBridge.unpause.selector, unpauseClass);
        e[10] = SableGovernor.AllowEntry(risk, SableRiskConfig.addMarket.selector, std);
        e[11] = SableGovernor.AllowEntry(risk, SableRiskConfig.setMarketParams.selector, std);
        e[12] = SableGovernor.AllowEntry(risk, SableRiskConfig.setOracleConfig.selector, std);
        e[13] = SableGovernor.AllowEntry(risk, SableRiskConfig.setCloseOnly.selector, std);
        e[14] = SableGovernor.AllowEntry(risk, SableRiskConfig.setGlobalParam.selector, std);
        e[15] = SableGovernor.AllowEntry(oracle, SableOracle.setCalendar.selector, std);
        e[16] = SableGovernor.AllowEntry(oracle, SableOracle.setHoliday.selector, std);
        e[17] = SableGovernor.AllowEntry(oracle, SableOracle.clearCircuitBreaker.selector, std);
        e[18] = SableGovernor.AllowEntry(oracle, SableOracle.confirmCorporateAction.selector, std);
        e[19] = SableGovernor.AllowEntry(fees, FeeCollector.setRecipient.selector, std);
    }

    /// Owners sorted strictly ascending (SableMultisig requires it); duplicates and zero are refused.
    function sortedOwners(address[] memory owners) public pure returns (address[] memory s) {
        s = new address[](owners.length);
        for (uint256 i = 0; i < owners.length; ++i) {
            s[i] = owners[i];
        }
        for (uint256 i = 1; i < s.length; ++i) {
            address x = s[i];
            uint256 j = i;
            while (j > 0 && s[j - 1] > x) {
                s[j] = s[j - 1];
                --j;
            }
            s[j] = x;
        }
        for (uint256 i = 0; i < s.length; ++i) {
            if (s[i] == address(0)) revert BadConfig("zero address in MULTISIG_OWNERS");
            if (i > 0 && s[i] == s[i - 1]) revert BadConfig("duplicate address in MULTISIG_OWNERS");
        }
    }

    function _validate(Config memory cfg, address[] memory owners) internal view {
        if (owners.length == 0) revert BadConfig("MULTISIG_OWNERS is empty");
        if (cfg.threshold == 0 || cfg.threshold > owners.length) {
            revert BadConfig("MULTISIG_THRESHOLD outside [1, owners]");
        }
        if (block.chainid == ROBINHOOD_MAINNET && cfg.threshold < 2) {
            revert BadConfig("MULTISIG_THRESHOLD must be at least 2 on mainnet");
        }
        if (cfg.guardianRoot == bytes32(0)) revert BadConfig("GUARDIAN_ROOT is zero");
        for (uint256 i = 0; i < owners.length; ++i) {
            if (cfg.feeRecipient != address(0) && owners[i] == cfg.feeRecipient) {
                revert BadConfig("FEE_RECIPIENT may not be a multisig owner (it holds no admin role)");
            }
        }
    }

    /// Post-deploy reads: multisig owners/threshold, governor wiring and every allowlist entry with its delay.
    function check(Config memory cfg, Deployed memory d) public view {
        SableMultisig ms = SableMultisig(payable(d.plan.multisig));
        SableGovernor gov = SableGovernor(d.plan.governor);
        require(ms.threshold() == cfg.threshold, "multisig threshold");
        address[] memory o = ms.getOwners();
        require(o.length == d.owners.length, "multisig owner count");
        for (uint256 i = 0; i < o.length; ++i) {
            require(o[i] == d.owners[i] && ms.isOwner(o[i]), "multisig owners");
        }
        require(gov.multisig() == d.plan.multisig, "governor multisig");
        require(address(gov.verifier()) == d.plan.wotsVerifier, "governor verifier");
        require(gov.guardianRoot() == cfg.guardianRoot, "guardian root");
        require(gov.vault() == planned(d.plan, SLOT_VAULT), "governor vault");
        require(gov.standardDelay() == cfg.standardDelay, "standard delay");
        require(gov.bridgeUnpauseDelay() == cfg.bridgeUnpauseDelay, "bridge unpause delay");
        require(gov.allowlistLength() == d.allowlist.length + 1, "allowlist length");
        for (uint256 i = 0; i < d.allowlist.length; ++i) {
            SableGovernor.AllowEntry memory e = d.allowlist[i];
            uint64 want = e.delayClass == 1 ? cfg.bridgeUnpauseDelay : cfg.standardDelay;
            require(gov.delayFor(e.target, e.selector) == want, "allowlist entry");
        }
        require(gov.isAllowed(address(gov), SableGovernor.setDelays.selector), "setDelays entry");
        require(WotsVerifier(d.plan.wotsVerifier).LEAVES() == 1024, "wots");
    }

    // ------------------------------------------------------------------ output

    function write(Config memory cfg, Deployed memory d, string memory path) public {
        string memory c = "contracts";
        vm.serializeAddress(c, "SableMultisig", d.plan.multisig);
        vm.serializeAddress(c, "WotsVerifier", d.plan.wotsVerifier);
        string memory contracts = vm.serializeAddress(c, "SableGovernor", d.plan.governor);

        string memory pl = "plan";
        vm.serializeAddress(pl, "deployer", d.plan.deployer);
        string memory plan = vm.serializeUint(pl, "baseNonce", d.plan.baseNonce);

        string memory pr = "predicted";
        string memory predicted;
        for (uint256 s = 0; s < SLOT_COUNT; ++s) {
            if (s == SLOT_PERPS_WIRING) continue;
            predicted = vm.serializeAddress(pr, slotName(s), planned(d.plan, s));
        }

        string[] memory entries = new string[](d.allowlist.length);
        for (uint256 i = 0; i < d.allowlist.length; ++i) {
            SableGovernor.AllowEntry memory e = d.allowlist[i];
            entries[i] = string.concat(
                "{\"target\":\"",
                vm.toString(e.target),
                "\",\"selector\":\"",
                vm.toString(abi.encodePacked(e.selector)),
                "\",\"delayClass\":",
                vm.toString(uint256(e.delayClass)),
                "}"
            );
        }

        string memory p = "params";
        vm.serializeAddress(p, "multisigOwners", d.owners);
        vm.serializeUint(p, "multisigThreshold", cfg.threshold);
        vm.serializeBytes32(p, "guardianRoot", cfg.guardianRoot);
        vm.serializeUint(p, "standardDelay", cfg.standardDelay);
        vm.serializeUint(p, "bridgeUnpauseDelay", cfg.bridgeUnpauseDelay);
        string memory params = vm.serializeAddress(p, "feeRecipient", cfg.feeRecipient);

        string memory j = "governance";
        vm.serializeUint(j, "chainId", block.chainid);
        vm.serializeString(j, "gitCommit", vm.envOr("GIT_COMMIT", string("")));
        vm.serializeString(j, "script", "packages/contracts/script/DeployGovernance.s.sol");
        vm.serializeUint(j, "scriptBlock", block.number);
        vm.serializeString(j, "plan", plan);
        vm.serializeString(j, "contracts", contracts);
        vm.serializeString(j, "predicted", predicted);
        vm.serializeString(j, "allowlist", entries);
        vm.serializeString(j, "compiler", serializeCompiler());
        string memory out = vm.serializeString(j, "params", params);
        vm.writeJson(out, path);
        console2.log("governance deployment written to", path);
    }

    function _u64(uint256 v) internal pure returns (uint64) {
        if (v > type(uint64).max) revert BadConfig("delay does not fit uint64");
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint64(v);
    }
}
