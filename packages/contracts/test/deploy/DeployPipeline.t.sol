// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {DeployPlan} from "../../script/DeployPlan.sol";
import {DeployGovernance} from "../../script/DeployGovernance.s.sol";
import {DeployStage1} from "../../script/DeployStage1.s.sol";
import {DeployStage2} from "../../script/DeployStage2.s.sol";
import {DeployStage3} from "../../script/DeployStage3.s.sol";
import {SableMultisig} from "../../src/gov/SableMultisig.sol";
import {SableGovernor} from "../../src/gov/SableGovernor.sol";
import {SableVerifierRouter} from "../../src/core/SableVerifierRouter.sol";
import {SableVault} from "../../src/core/SableVault.sol";
import {BtcHeaderRelay} from "../../src/bridge/BtcHeaderRelay.sol";
import {DepositRegistry} from "../../src/bridge/DepositRegistry.sol";
import {ReserveLedger} from "../../src/bridge/ReserveLedger.sol";
import {SableBridge} from "../../src/bridge/SableBridge.sol";
import {SableSats} from "../../src/bridge/SableSats.sol";
import {SableRiskConfig} from "../../src/perps/SableRiskConfig.sol";
import {SableOracle} from "../../src/perps/SableOracle.sol";
import {SablePool} from "../../src/perps/SablePool.sol";
import {SablePerps} from "../../src/perps/SablePerps.sol";
import {FeeCollector} from "../../src/perps/FeeCollector.sol";
import {MockAggregator} from "../perps/mocks/MockAggregator.sol";
import {MockSats} from "../perps/mocks/MockSats.sol";

/// @notice The planned deploy pipeline (governance -> stage 1 -> stage 2 -> stage 3) on a local EVM with the chain
///         id set to Robinhood Chain mainnet (4663): predicted addresses, admin wiring, the fee recipient (the
///         company address) holding no admin role, the fixed governor allowlist, and every refusal.
///         Bitcoin data is the real mainnet checkpoint at height 2016 from kat/btc.json; the xpubs are the public
///         BIP-32 test-vector keys from the same file (test-only). The sequencer feed is a test mock.
contract DeployPipelineTest is Test {
    address internal constant COMPANY = 0x54d6A3C2cED47946CD7659C9adc28E6239370d16;
    uint256 internal constant MAINNET = 4663;
    bytes32 internal constant ROOT = keccak256("guardian tree root (test)");

    DeployGovernance internal gov;
    DeployStage1 internal s1;
    DeployStage2 internal s2;
    DeployStage3 internal s3;
    MockAggregator internal seqFeed;
    address internal ownerA = makeAddr("ownerA");
    address internal ownerB = makeAddr("ownerB");
    address internal ownerC = makeAddr("ownerC");
    address internal operator = makeAddr("operator");
    address internal attester = makeAddr("attester");
    address internal pauser = makeAddr("pauser");
    string internal kat;

    function setUp() public {
        vm.chainId(MAINNET);
        vm.warp(1_797_206_400);
        gov = new DeployGovernance();
        s1 = new DeployStage1();
        s2 = new DeployStage2();
        s3 = new DeployStage3();
        seqFeed = new MockAggregator(0);
        kat = vm.readFile("../../kat/btc.json");
    }

    // ------------------------------------------------------------------ configs

    function _govCfg() internal view returns (DeployGovernance.Config memory c) {
        c.owners = new address[](3);
        c.owners[0] = ownerC;
        c.owners[1] = ownerA;
        c.owners[2] = ownerB;
        c.threshold = 2;
        c.guardianRoot = ROOT;
        c.standardDelay = 48 hours;
        c.bridgeUnpauseDelay = 24 hours;
        c.feeRecipient = COMPANY;
    }

    function _s2Cfg() internal view returns (DeployStage2.Config memory c) {
        c.btcNetwork = "mainnet";
        c.checkpointHeader = vm.parseJsonBytes(kat, ".chains.early.checkpoint.header");
        c.checkpointHeight = vm.parseJsonUint(kat, ".chains.early.checkpoint.height");
        c.checkpointChainwork = vm.parseJsonUint(kat, ".chains.early.checkpoint.chainwork");
        uint256[] memory ts = vm.parseJsonUintArray(kat, ".chains.early.checkpoint.priorTimestamps");
        c.priorTimestamps = new uint32[](ts.length);
        for (uint256 i = 0; i < ts.length; ++i) {
            c.priorTimestamps[i] = uint32(ts[i]);
        }
        c.custodyXpubs = vm.parseJsonStringArray(kat, ".addresses.depositXpubs");
        c.custodyThreshold = 2;
        c.operator = operator;
        c.attester = attester;
        c.pauseGuardians = new address[](1);
        c.pauseGuardians[0] = pauser;
        c.satsName = "Sable Sats";
        c.satsSymbol = "sbSATS";
        c.maxAttestationAge = 2 hours;
        c.params = SableBridge.Params({
            minConf: 6,
            minDepositSats: 10_000,
            perDepositCapSats: 10_000_000,
            mintLimitPer24hSats: 200_000_000,
            globalSupplyCapSats: 1_000_000_000,
            minWithdrawalSats: 20_000,
            payoutSlaSec: 24 hours,
            pauseExpirySec: 14 days
        });
    }

    function _s3Cfg(DeployPlan.Plan memory p) internal view returns (DeployStage3.Config memory c) {
        c.sats = _at(p, 10);
        c.wotsVerifier = p.wotsVerifier;
        c.sequencerFeed = address(seqFeed);
        c.governor = p.governor;
        c.feeRecipient = COMPANY;
        c.minExecutionFee = 100;
        c.lpName = "Sablehood Pool Share";
        c.lpSymbol = "sLP";
        c.markets = new DeployStage3.Market[](0);
        c.calendars = new DeployStage3.Calendar[](0);
    }

    function _at(DeployPlan.Plan memory p, uint256 slot) internal pure returns (address) {
        return vm.computeCreateAddress(p.deployer, p.baseNonce + slot);
    }

    struct All {
        DeployGovernance.Deployed g;
        DeployStage1.Deployed d1;
        DeployStage2.Deployed d2;
        DeployStage3.Deployed d3;
    }

    function _runAll() internal returns (All memory a) {
        a.g = gov.deploy(_govCfg());
        a.d1 = s1.deployPlanned(a.g.plan);
        a.d2 = s2.deployPlanned(a.g.plan, _s2Cfg());
        a.d3 = s3.deployPlanned(a.g.plan, _s3Cfg(a.g.plan));
    }

    // ------------------------------------------------------------------ the ordered full run

    function test_fullRun_addressesMatchPlan() public {
        All memory a = _runAll();
        DeployPlan.Plan memory p = a.g.plan;
        assertEq(p.deployer, DEFAULT_SENDER);
        address[20] memory got = [
            p.multisig,
            p.wotsVerifier,
            p.governor,
            a.d1.ecdsaVerifier,
            a.d1.router,
            a.d1.vault,
            a.d1.keys,
            a.d2.relay,
            a.d2.registry,
            a.d2.ledger,
            a.d2.sats,
            a.d2.bridge,
            a.d3.riskConfig,
            a.d3.oracle,
            a.d3.pool,
            a.d3.feeCollector,
            a.d3.calc,
            a.d3.perps,
            address(0),
            a.d3.views
        ];
        for (uint256 s = 0; s < 20; ++s) {
            if (s == 18) continue; // pool.setPerps call
            assertEq(got[s], _at(p, s), "planned address");
            assertGt(got[s].code.length, 0, "code");
        }
        assertEq(vm.getNonce(p.deployer), p.baseNonce + 20, "deployer used exactly the planned nonces");
        assertEq(a.d1.wotsVerifier, p.wotsVerifier, "stage 1 reuses the governance WotsVerifier");
        assertTrue(a.d2.relayMainnet);
        assertFalse(BtcHeaderRelay(a.d2.relay).SIGNET_MODE());
    }

    function test_fullRun_adminWiring() public {
        All memory a = _runAll();
        DeployPlan.Plan memory p = a.g.plan;
        SableMultisig ms = SableMultisig(payable(p.multisig));
        SableGovernor g = SableGovernor(p.governor);

        // multisig: sorted owners, threshold 2
        address[] memory o = ms.getOwners();
        assertEq(o.length, 3);
        assertTrue(o[0] < o[1] && o[1] < o[2]);
        assertEq(ms.threshold(), 2);
        // governor: multisig proposer, guardian root, vault recorded (and refused as a target), delays
        assertEq(g.multisig(), p.multisig);
        assertEq(g.guardianRoot(), ROOT);
        assertEq(address(g.verifier()), p.wotsVerifier);
        assertEq(g.vault(), a.d1.vault);
        assertEq(g.standardDelay(), 48 hours);
        assertEq(g.bridgeUnpauseDelay(), 24 hours);
        // stage 1
        assertEq(SableVerifierRouter(a.d1.router).admin(), p.governor, "router admin = governor");
        assertEq(SableVerifierRouter(a.d1.router).pendingAdmin(), address(0));
        assertEq(SableVault(payable(a.d1.vault)).owner(), p.multisig, "vault owner = multisig");
        assertEq(address(SableVault(payable(a.d1.vault)).verifier()), p.wotsVerifier);
        // stage 2
        assertEq(DepositRegistry(a.d2.registry).GOVERNOR(), p.governor);
        assertEq(DepositRegistry(a.d2.registry).operator(), operator);
        assertEq(ReserveLedger(a.d2.ledger).GOVERNOR(), p.governor);
        assertEq(ReserveLedger(a.d2.ledger).attester(), attester);
        assertEq(SableBridge(a.d2.bridge).GOVERNOR(), p.governor);
        assertTrue(SableBridge(a.d2.bridge).isPauseGuardian(pauser));
        assertEq(SableSats(a.d2.sats).BRIDGE(), a.d2.bridge);
        // stage 3
        assertEq(SableRiskConfig(a.d3.riskConfig).governor(), p.governor);
        assertEq(SableOracle(a.d3.oracle).governor(), p.governor);
        assertEq(FeeCollector(a.d3.feeCollector).governor(), p.governor);
        assertEq(address(SablePerps(a.d3.perps).sats()), a.d2.sats);
        assertEq(SablePool(a.d3.pool).perps(), a.d3.perps);
        assertFalse(a.d3.marketsListed);
        assertEq(SableRiskConfig(a.d3.riskConfig).marketCount(), 0, "markets stay off until feeds are verified");
    }

    function test_fullRun_feeRecipientIsCompanyAndHoldsNoRole() public {
        All memory a = _runAll();
        DeployPlan.Plan memory p = a.g.plan;
        assertEq(FeeCollector(a.d3.feeCollector).recipient(), COMPANY, "fee recipient = company address");
        assertTrue(COMPANY != p.governor && COMPANY != p.multisig && COMPANY != p.deployer);
        assertFalse(SableMultisig(payable(p.multisig)).isOwner(COMPANY), "not a multisig owner");
        assertTrue(SableVerifierRouter(a.d1.router).admin() != COMPANY, "not router admin");
        assertTrue(SableVault(payable(a.d1.vault)).owner() != COMPANY, "not vault owner");
        assertTrue(SableRiskConfig(a.d3.riskConfig).governor() != COMPANY, "not governor");
        assertTrue(FeeCollector(a.d3.feeCollector).governor() != COMPANY, "cannot change the recipient itself");
        assertTrue(DepositRegistry(a.d2.registry).operator() != COMPANY);
        assertTrue(ReserveLedger(a.d2.ledger).attester() != COMPANY);
        assertFalse(SableBridge(a.d2.bridge).isPauseGuardian(COMPANY));
        // it cannot change the recipient
        vm.prank(COMPANY);
        vm.expectRevert(FeeCollector.NotGovernor.selector);
        FeeCollector(a.d3.feeCollector).setRecipient(address(1));
    }

    function test_fullRun_allowlist() public {
        All memory a = _runAll();
        DeployPlan.Plan memory p = a.g.plan;
        SableGovernor g = SableGovernor(p.governor);
        assertEq(g.allowlistLength(), 21);
        SableGovernor.AllowEntry[] memory list = g.allowlist();
        for (uint256 i = 0; i < list.length; ++i) {
            assertGt(list[i].target.code.length, 0, "every allowlisted target exists after the full run");
            assertTrue(list[i].target != a.d1.vault, "vault never a target");
            assertTrue(list[i].target != a.d2.sats && list[i].target != a.d3.pool && list[i].target != a.d3.perps);
        }
        assertTrue(g.isAllowed(a.d3.feeCollector, FeeCollector.setRecipient.selector));
        assertTrue(g.isAllowed(a.d1.router, SableVerifierRouter.setVerifier.selector));
        assertEq(g.delayFor(a.d2.bridge, SableBridge.unpause.selector), 24 hours);
        assertEq(g.delayFor(a.d2.bridge, SableBridge.setParams.selector), 48 hours);
        assertFalse(g.isAllowed(a.d1.vault, SableVault.sweepSurplus.selector));

        // the multisig proposes through the governor; the vault and minting are refused
        vm.startPrank(p.multisig);
        uint256 id = g.propose(a.d3.feeCollector, abi.encodeCall(FeeCollector.setRecipient, (address(0xBEEF))));
        assertEq(id, 1);
        vm.expectRevert(
            abi.encodeWithSelector(SableGovernor.NotAllowed.selector, a.d1.vault, SableVault.sweepSurplus.selector)
        );
        g.propose(a.d1.vault, abi.encodeCall(SableVault.sweepSurplus, (address(0), address(1))));
        vm.expectRevert(abi.encodeWithSelector(SableGovernor.NotAllowed.selector, a.d2.sats, SableSats.mint.selector));
        g.propose(a.d2.sats, abi.encodeCall(SableSats.mint, (address(1), 1)));
        vm.stopPrank();
        // the company address cannot propose
        vm.prank(COMPANY);
        vm.expectRevert(SableGovernor.NotMultisig.selector);
        g.propose(a.d3.feeCollector, abi.encodeCall(FeeCollector.setRecipient, (COMPANY)));
    }

    // ------------------------------------------------------------------ files
    // run() reads env vars, which are shared by every test in the process (DeployStage3Test sets several of the
    // same names), so the env path is exercised end to end by scripts/deploy/rehearse-anvil.sh instead. Here:
    // the stage files the scripts write, and the plan read back from the governance file.

    function test_files_roundTrip() public {
        string memory dir = "../../deployments/.test/roundtrip";
        vm.createDir(dir, true);
        string memory govFile = string.concat(dir, "/4663.governance.json");
        DeployGovernance.Config memory gc = _govCfg();
        DeployGovernance.Deployed memory g = gov.deploy(gc);
        gov.write(gc, g, govFile);

        DeployPlan.Plan memory p = s1.readPlan(govFile);
        assertEq(p.deployer, g.plan.deployer);
        assertEq(p.baseNonce, g.plan.baseNonce);
        assertEq(p.multisig, g.plan.multisig);
        assertEq(p.wotsVerifier, g.plan.wotsVerifier);
        assertEq(p.governor, g.plan.governor);
        string memory j = vm.readFile(govFile);
        assertEq(vm.parseJsonUint(j, ".chainId"), MAINNET);
        assertEq(vm.parseJsonAddress(j, ".predicted.FeeCollector"), _at(p, 15));
        assertEq(vm.parseJsonAddress(j, ".predicted.SableSats"), _at(p, 10));
        assertEq(vm.parseJsonAddress(j, ".params.feeRecipient"), COMPANY);
        assertEq(vm.parseJsonBytes32(j, ".params.guardianRoot"), ROOT);
        assertEq(vm.parseJsonUint(j, ".params.multisigThreshold"), 2);
        address[] memory owners = vm.parseJsonAddressArray(j, ".params.multisigOwners");
        assertEq(owners.length, 3);
        assertTrue(owners[0] < owners[1] && owners[1] < owners[2], "owners recorded sorted");
        assertEq(vm.parseJsonAddress(j, ".allowlist[19].target"), _at(p, 15));
        assertEq(vm.parseJsonUint(j, ".allowlist[9].delayClass"), 1, "bridge unpause entry");

        s1.deployPlanned(p);
        DeployStage2.Config memory c2 = _s2Cfg();
        DeployStage2.Deployed memory d2 = s2.deployPlanned(p, c2);
        string memory s2File = string.concat(dir, "/4663.stage2.json");
        s2.write(p, c2, d2, s2File);
        string memory j2 = vm.readFile(s2File);
        assertEq(vm.parseJsonAddress(j2, ".contracts.SableSats"), _at(p, 10));
        assertEq(vm.parseJsonString(j2, ".artifacts.BtcHeaderRelay"), "BtcHeaderRelayMainnet");
        assertEq(vm.parseJsonUint(j2, ".custody.threshold"), 2);
        assertEq(vm.parseJsonStringArray(j2, ".custody.xpubs")[2], c2.custodyXpubs[2]);
        assertEq(vm.parseJsonAddress(j2, ".params.bridgeOperator"), operator);

        // a governance file from another chain is refused
        vm.chainId(46630);
        vm.expectRevert(
            abi.encodeWithSelector(DeployPlan.PlanFile.selector, "governance file is for another chain", govFile)
        );
        s1.readPlan(govFile);
    }

    function test_stage2_refusesMissingInputs() public {
        // nothing sets BTC_NETWORK in the test process
        vm.expectRevert(abi.encodeWithSelector(DeployStage2.MissingInput.selector, "BTC_NETWORK"));
        s2.readConfig();
    }

    // ------------------------------------------------------------------ refusals: governance

    function test_governance_refusesThresholdBelowTwoOnMainnet() public {
        DeployGovernance.Config memory c = _govCfg();
        c.threshold = 1;
        vm.expectRevert(
            abi.encodeWithSelector(
                DeployGovernance.BadConfig.selector, "MULTISIG_THRESHOLD must be at least 2 on mainnet"
            )
        );
        gov.deploy(c);
    }

    function test_governance_thresholdOneAllowedOnTestnet() public {
        vm.chainId(46630);
        DeployGovernance.Config memory c = _govCfg();
        c.threshold = 1;
        DeployGovernance.Deployed memory g = gov.deploy(c);
        assertEq(SableMultisig(payable(g.plan.multisig)).threshold(), 1);
    }

    function test_governance_refusesFeeRecipientAsOwner() public {
        DeployGovernance.Config memory c = _govCfg();
        c.owners[1] = COMPANY;
        vm.expectRevert(
            abi.encodeWithSelector(
                DeployGovernance.BadConfig.selector,
                "FEE_RECIPIENT may not be a multisig owner (it holds no admin role)"
            )
        );
        gov.deploy(c);
    }

    function test_governance_refusesDeployerAsOwnerOnMainnet() public {
        DeployGovernance.Config memory c = _govCfg();
        c.owners[2] = DEFAULT_SENDER;
        vm.expectRevert(
            abi.encodeWithSelector(
                DeployGovernance.BadConfig.selector, "the deployer key may not be a multisig owner on mainnet"
            )
        );
        gov.deploy(c);
    }

    function test_governance_refusesBadOwnersAndRoot() public {
        DeployGovernance.Config memory c = _govCfg();
        c.owners[1] = c.owners[0];
        vm.expectRevert(
            abi.encodeWithSelector(DeployGovernance.BadConfig.selector, "duplicate address in MULTISIG_OWNERS")
        );
        gov.deploy(c);
        c = _govCfg();
        c.threshold = 4;
        vm.expectRevert(
            abi.encodeWithSelector(DeployGovernance.BadConfig.selector, "MULTISIG_THRESHOLD outside [1, owners]")
        );
        gov.deploy(c);
        c = _govCfg();
        c.guardianRoot = bytes32(0);
        vm.expectRevert(abi.encodeWithSelector(DeployGovernance.BadConfig.selector, "GUARDIAN_ROOT is zero"));
        gov.deploy(c);
    }

    // ------------------------------------------------------------------ refusals: the plan

    function test_stage1_refusesWhenDeployerNonceMoved() public {
        DeployGovernance.Deployed memory g = gov.deploy(_govCfg());
        vm.startBroadcast();
        new MockAggregator(0); // an unplanned transaction from the deployer
        vm.stopBroadcast();
        vm.expectRevert(
            abi.encodeWithSelector(DeployPlan.OffPlanNonce.selector, g.plan.baseNonce + 4, g.plan.baseNonce + 3)
        );
        s1.deployPlanned(g.plan);
    }

    function test_stage1_refusesAnotherDeployer() public {
        DeployGovernance.Deployed memory g = gov.deploy(_govCfg());
        DeployPlan.Plan memory p = g.plan;
        p.deployer = makeAddr("someone else");
        vm.expectRevert(abi.encodeWithSelector(DeployPlan.OffPlanDeployer.selector, DEFAULT_SENDER, p.deployer));
        s1.deployPlanned(p);
    }

    function test_readPlan_refusesMissingFile() public {
        vm.expectRevert(
            abi.encodeWithSelector(
                DeployPlan.PlanFile.selector,
                "governance file not found (run DeployGovernance first)",
                "../../deployments/.test/none.json"
            )
        );
        s1.readPlan("../../deployments/.test/none.json");
    }

    // ------------------------------------------------------------------ refusals: stage 2 (gated inputs)

    function _afterStage1() internal returns (DeployPlan.Plan memory p) {
        p = gov.deploy(_govCfg()).plan;
        s1.deployPlanned(p);
    }

    function test_stage2_refusesBeforeStage1() public {
        DeployPlan.Plan memory p = gov.deploy(_govCfg()).plan;
        vm.expectRevert(
            abi.encodeWithSelector(DeployStage2.BadInput.selector, "GOVERNANCE_FILE", "stage 1 is not deployed yet")
        );
        s2.deployPlanned(p, _s2Cfg());
    }

    function test_stage2_refusesPrivateKeysAndWrongCounts() public {
        DeployPlan.Plan memory p = _afterStage1();
        DeployStage2.Config memory c = _s2Cfg();
        bytes memory x = bytes(c.custodyXpubs[0]);
        x[2] = "r";
        x[3] = "v"; // "xprv"
        c.custodyXpubs[0] = string(x);
        vm.expectRevert(
            abi.encodeWithSelector(
                DeployStage2.BadInput.selector,
                "CUSTODY_XPUBS",
                "public keys only: xpub on Bitcoin mainnet, tpub otherwise"
            )
        );
        s2.deployPlanned(p, c);

        c = _s2Cfg();
        string[] memory two = new string[](2);
        (two[0], two[1]) = (c.custodyXpubs[0], c.custodyXpubs[1]);
        c.custodyXpubs = two;
        vm.expectRevert(
            abi.encodeWithSelector(DeployStage2.BadInput.selector, "CUSTODY_XPUBS", "exactly three xpubs are required")
        );
        s2.deployPlanned(p, c);
    }

    function test_stage2_refusesSignetOnMainnetAndBadCheckpoint() public {
        DeployPlan.Plan memory p = _afterStage1();
        DeployStage2.Config memory c = _s2Cfg();
        c.btcNetwork = "signet";
        vm.expectRevert(
            abi.encodeWithSelector(
                DeployStage2.BadInput.selector,
                "BTC_NETWORK",
                "Robinhood Chain mainnet deploys against Bitcoin mainnet only"
            )
        );
        s2.deployPlanned(p, c);
        c = _s2Cfg();
        c.checkpointHeight = 2017;
        vm.expectRevert(
            abi.encodeWithSelector(
                DeployStage2.BadInput.selector, "BTC_CHECKPOINT_HEIGHT", "not a retarget boundary (multiple of 2016)"
            )
        );
        s2.deployPlanned(p, c);
    }

    function test_stage2_refusesAdminAsOperationalKey() public {
        DeployPlan.Plan memory p = _afterStage1();
        DeployStage2.Config memory c = _s2Cfg();
        c.pauseGuardians[0] = p.multisig;
        vm.expectRevert(
            abi.encodeWithSelector(
                DeployStage2.BadInput.selector,
                "PAUSE_GUARDIANS",
                "may not be the governor, the multisig or the deployer"
            )
        );
        s2.deployPlanned(p, c);
    }

    // ------------------------------------------------------------------ refusals: stage 3

    function test_stage3_refusesBeforeStage2() public {
        DeployPlan.Plan memory p = _afterStage1();
        DeployStage3.Config memory c = _s3Cfg(p);
        vm.expectRevert(abi.encodeWithSelector(DeployStage3.NoCode.selector, "SATS", _at(p, 10)));
        s3.deployPlanned(p, c);
    }

    function test_stage3_refusesFeeRecipientWithRole() public {
        DeployPlan.Plan memory p = _afterStage1();
        s2.deployPlanned(p, _s2Cfg());
        DeployStage3.Config memory c = _s3Cfg(p);
        c.feeRecipient = ownerB;
        vm.expectRevert(abi.encodeWithSelector(DeployStage3.FeeRecipientHasRole.selector, "multisig owner"));
        s3.deployPlanned(p, c);
        c.feeRecipient = p.multisig;
        vm.expectRevert(abi.encodeWithSelector(DeployStage3.FeeRecipientHasRole.selector, "multisig"));
        s3.deployPlanned(p, c);
        c.feeRecipient = p.governor;
        vm.expectRevert(abi.encodeWithSelector(DeployStage3.FeeRecipientHasRole.selector, "governor"));
        s3.deployPlanned(p, c);
    }

    function test_stage3_refusesOffPlanSats() public {
        DeployPlan.Plan memory p = _afterStage1();
        s2.deployPlanned(p, _s2Cfg());
        DeployStage3.Config memory c = _s3Cfg(p);
        c.sats = address(new SableSats("x", "x", address(this)));
        vm.expectRevert(abi.encodeWithSelector(DeployStage3.OffPlanInput.selector, "SATS", c.sats, _at(p, 10)));
        s3.deployPlanned(p, c);
    }

    // ------------------------------------------------------------------ stage 3 on an existing BTC token

    function _s3External(DeployPlan.Plan memory p) internal returns (DeployStage3.Config memory c) {
        c = _s3Cfg(p);
        c.sats = address(new MockSats());
        c.externalCollateral = true;
    }

    function test_stage3_externalCollateral_skipsStage2AndStaysOnPlan() public {
        DeployPlan.Plan memory p = _afterStage1();
        DeployStage3.Config memory c = _s3External(p);
        // stage 2's slots are used up (deploy.sh: zero-value self-transfers) so stage 3 starts at its planned nonce
        vm.setNonce(p.deployer, uint64(p.baseNonce + 12));
        DeployStage3.Deployed memory d = s3.deployPlanned(p, c);
        assertEq(d.riskConfig, _at(p, 12));
        assertEq(d.oracle, _at(p, 13));
        assertEq(d.pool, _at(p, 14));
        assertEq(d.feeCollector, _at(p, 15));
        assertEq(d.perps, _at(p, 17));
        assertEq(d.views, _at(p, 19));
        assertEq(address(SablePerps(d.perps).sats()), c.sats);
        assertEq(SablePool(d.pool).asset(), c.sats);
        assertEq(SablePool(d.pool).decimals(), 8);
        assertEq(SableRiskConfig(d.riskConfig).governor(), p.governor);
        // the governor's immutable allowlist covers the planned risk config, so it can list markets
        SableGovernor g = SableGovernor(p.governor);
        assertTrue(g.isAllowed(d.riskConfig, SableRiskConfig.addMarket.selector));
    }

    function test_stage3_externalCollateral_refusesStage2NonceSlotsUnused() public {
        DeployPlan.Plan memory p = _afterStage1();
        DeployStage3.Config memory c = _s3External(p);
        vm.expectRevert();
        s3.deployPlanned(p, c);
    }

    function test_stage3_externalCollateral_refusesNon8Decimals() public {
        DeployPlan.Plan memory p = _afterStage1();
        DeployStage3.Config memory c = _s3Cfg(p);
        c.sats = address(new SableRiskConfigDecimalsProbe());
        c.externalCollateral = true;
        vm.setNonce(p.deployer, uint64(p.baseNonce + 12));
        vm.expectRevert();
        s3.deployPlanned(p, c);
    }

    function test_stage3_noSequencerFeed_onlyWhenExplicit() public {
        DeployPlan.Plan memory p = _afterStage1();
        DeployStage3.Config memory c = _s3External(p);
        vm.setNonce(p.deployer, uint64(p.baseNonce + 12));
        c.sequencerFeed = address(0);
        vm.expectRevert(abi.encodeWithSelector(DeployStage3.ZeroInput.selector, "SEQUENCER_FEED"));
        s3.deployPlanned(p, c);
        c.noSequencerFeed = true;
        DeployStage3.Deployed memory d = s3.deployPlanned(p, c);
        assertEq(address(SableOracle(d.oracle).sequencerFeed()), address(0));
    }
}

/// 18-decimal token stand-in: refused as perps collateral.
contract SableRiskConfigDecimalsProbe {
    function decimals() external pure returns (uint8) {
        return 18;
    }
}
