// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {console2} from "forge-std/Script.sol";
import {DeployPlan} from "./DeployPlan.sol";
import {BtcLib} from "../src/bridge/BtcLib.sol";
import {BtcHeaderRelay, BtcHeaderRelayMainnet} from "../src/bridge/BtcHeaderRelay.sol";
import {DepositRegistry} from "../src/bridge/DepositRegistry.sol";
import {IBtcHeaderRelay, IDepositRegistry, IReserveLedger, ISableSats} from "../src/bridge/IBtcBridge.sol";
import {ReserveLedger} from "../src/bridge/ReserveLedger.sol";
import {SableBridge} from "../src/bridge/SableBridge.sol";
import {SableSats} from "../src/bridge/SableSats.sol";

/// Stage 2 (bridge) deployment, planned mode only (see DeployPlan; local stacks use DeployLocalStack):
///   BtcHeaderRelay(checkpoint) -> DepositRegistry(governor, BRIDGE_OPERATOR)
///   -> ReserveLedger(relay, planned SableSats, planned SableBridge, governor, RESERVES_ATTESTER, max age)
///   -> SableSats(SATS_NAME, SATS_SYMBOL, planned SableBridge) -> SableBridge(..., governor, PAUSE_GUARDIANS, params)
///
/// GATED: it refuses to run unless every input below is present. Nothing here is guessed: the checkpoint is
/// read from two independent Bitcoin sources (spec 6.2, V22) and recorded in docs/verification-log.md; the
/// xpubs are the custodians' PUBLIC keys (an extended private key is refused; custodian private keys never go
/// anywhere near this repo, CI or any env).
///
/// Required env:
///   GOVERNANCE_FILE                 governance file from DeployGovernance (stage 1 must be deployed already)
///   BTC_NETWORK                     "mainnet" | "signet" | "testnet4" | "regtest" ("mainnet" required on 4663)
///   BTC_CHECKPOINT_HEADER           80-byte header (hex) at a retarget boundary, >= 100 blocks deep
///   BTC_CHECKPOINT_HEIGHT           its height (multiple of 2016)
///   BTC_CHECKPOINT_CHAINWORK        cumulative chainwork including it (decimal or 0x-hex)
///   BTC_PRIOR_TIMESTAMPS            timestamps of the 10 blocks before it, oldest first, comma-separated
///   CUSTODY_XPUBS                   exactly three custodian xpubs (tpub on test networks), comma-separated
///   BRIDGE_OPERATOR                 btc-watcher operator address (registers deposit scripts; cannot move BTC)
///   RESERVES_ATTESTER               reserves job address (posts attestations)
///   PAUSE_GUARDIANS                 1-of-n pause keys, comma-separated
///   SATS_NAME, SATS_SYMBOL          sats token name/symbol (brand.ts satsToken)
///   BRIDGE_MIN_CONF, BRIDGE_MIN_DEPOSIT_SATS, BRIDGE_PER_DEPOSIT_CAP_SATS, BRIDGE_MINT_LIMIT_24H_SATS,
///   BRIDGE_GLOBAL_SUPPLY_CAP_SATS, BRIDGE_MIN_WITHDRAWAL_SATS, BRIDGE_PAYOUT_SLA_SEC, BRIDGE_PAUSE_EXPIRY_SEC,
///   RESERVES_MAX_ATTESTATION_AGE_SEC  ([DEFAULT] values from packages/config/src/risk.ts, in deploy/*.env)
/// Optional env: CUSTODY_THRESHOLD ([DEFAULT] 2 of 3), GIT_COMMIT, DEPLOYMENTS_DIR / DEPLOYMENTS_OUT_DIR.
/// Output: <DEPLOYMENTS_OUT_DIR>/<chainId>.stage2.json (addresses, params, custody descriptor inputs).
///
/// Reserve (change/consolidation) scripts are declared later through the governor
/// (ReserveLedger.addReserveScript is on the allowlist); this script does not declare any.
contract DeployStage2 is DeployPlan {
    uint256 internal constant ROBINHOOD_MAINNET = 4663;
    uint256 internal constant XPUB_LENGTH = 111;

    struct Config {
        string btcNetwork;
        bytes checkpointHeader;
        uint256 checkpointHeight;
        uint256 checkpointChainwork;
        uint32[] priorTimestamps;
        string[] custodyXpubs;
        uint256 custodyThreshold;
        address operator;
        address attester;
        address[] pauseGuardians;
        string satsName;
        string satsSymbol;
        uint256 maxAttestationAge;
        SableBridge.Params params;
    }

    struct Deployed {
        address relay;
        address registry;
        address ledger;
        address sats;
        address bridge;
        bool relayMainnet;
    }

    error MissingInput(string name);
    error BadInput(string name, string why);

    function run() external returns (Deployed memory d) {
        string memory govFile = vm.envOr("GOVERNANCE_FILE", string(""));
        if (bytes(govFile).length == 0) revert MissingInput("GOVERNANCE_FILE");
        Plan memory p = readPlan(govFile);
        Config memory cfg = readConfig();
        d = deployPlanned(p, cfg);
        write(p, cfg, d, stageFile(deploymentsOutDir(), "stage2"));
    }

    // ------------------------------------------------------------------ config

    function readConfig() public view returns (Config memory cfg) {
        cfg.btcNetwork = _str("BTC_NETWORK");
        cfg.checkpointHeader = _bytes("BTC_CHECKPOINT_HEADER");
        cfg.checkpointHeight = _uint("BTC_CHECKPOINT_HEIGHT");
        cfg.checkpointChainwork = _uint("BTC_CHECKPOINT_CHAINWORK");
        uint256[] memory ts = vm.envOr("BTC_PRIOR_TIMESTAMPS", ",", new uint256[](0));
        if (ts.length == 0) revert MissingInput("BTC_PRIOR_TIMESTAMPS");
        cfg.priorTimestamps = new uint32[](ts.length);
        for (uint256 i = 0; i < ts.length; ++i) {
            if (ts[i] > type(uint32).max) revert BadInput("BTC_PRIOR_TIMESTAMPS", "timestamp does not fit uint32");
            // forge-lint: disable-next-line(unsafe-typecast)
            cfg.priorTimestamps[i] = uint32(ts[i]);
        }
        cfg.custodyXpubs = vm.envOr("CUSTODY_XPUBS", ",", new string[](0));
        if (cfg.custodyXpubs.length == 0) revert MissingInput("CUSTODY_XPUBS");
        cfg.custodyThreshold = vm.envOr("CUSTODY_THRESHOLD", uint256(2));
        cfg.operator = _addr("BRIDGE_OPERATOR");
        cfg.attester = _addr("RESERVES_ATTESTER");
        cfg.pauseGuardians = vm.envOr("PAUSE_GUARDIANS", ",", new address[](0));
        if (cfg.pauseGuardians.length == 0) revert MissingInput("PAUSE_GUARDIANS");
        cfg.satsName = _str("SATS_NAME");
        cfg.satsSymbol = _str("SATS_SYMBOL");
        cfg.maxAttestationAge = _uint("RESERVES_MAX_ATTESTATION_AGE_SEC");
        cfg.params = SableBridge.Params({
            minConf: uint32(_bounded("BRIDGE_MIN_CONF", type(uint32).max)),
            minDepositSats: uint64(_bounded("BRIDGE_MIN_DEPOSIT_SATS", type(uint64).max)),
            perDepositCapSats: uint64(_bounded("BRIDGE_PER_DEPOSIT_CAP_SATS", type(uint64).max)),
            mintLimitPer24hSats: uint64(_bounded("BRIDGE_MINT_LIMIT_24H_SATS", type(uint64).max)),
            globalSupplyCapSats: uint64(_bounded("BRIDGE_GLOBAL_SUPPLY_CAP_SATS", type(uint64).max)),
            minWithdrawalSats: uint64(_bounded("BRIDGE_MIN_WITHDRAWAL_SATS", type(uint64).max)),
            payoutSlaSec: uint32(_bounded("BRIDGE_PAYOUT_SLA_SEC", type(uint32).max)),
            pauseExpirySec: uint32(_bounded("BRIDGE_PAUSE_EXPIRY_SEC", type(uint32).max))
        });
    }

    /// Refuses any missing or malformed input before anything is broadcast.
    function validate(Plan memory p, Config memory cfg) public view returns (bool relayMainnet) {
        bytes32 net = keccak256(bytes(cfg.btcNetwork));
        relayMainnet = net == keccak256("mainnet");
        if (!relayMainnet && net != keccak256("signet") && net != keccak256("testnet4") && net != keccak256("regtest"))
        {
            revert BadInput("BTC_NETWORK", "must be mainnet, signet, testnet4 or regtest");
        }
        if (block.chainid == ROBINHOOD_MAINNET && !relayMainnet) {
            revert BadInput("BTC_NETWORK", "Robinhood Chain mainnet deploys against Bitcoin mainnet only");
        }
        if (cfg.checkpointHeader.length != BtcLib.HEADER_SIZE) {
            revert BadInput("BTC_CHECKPOINT_HEADER", "not 80 bytes");
        }
        if (cfg.checkpointHeight % BtcLib.RETARGET_INTERVAL != 0) {
            revert BadInput("BTC_CHECKPOINT_HEIGHT", "not a retarget boundary (multiple of 2016)");
        }
        if (cfg.checkpointChainwork == 0) revert BadInput("BTC_CHECKPOINT_CHAINWORK", "zero");
        if (relayMainnet ? cfg.priorTimestamps.length != 10 : cfg.priorTimestamps.length > 10) {
            revert BadInput("BTC_PRIOR_TIMESTAMPS", "need the 10 timestamps before the checkpoint");
        }

        if (cfg.custodyXpubs.length != 3) revert BadInput("CUSTODY_XPUBS", "exactly three xpubs are required");
        bytes4 prefix = relayMainnet ? bytes4("xpub") : bytes4("tpub");
        for (uint256 i = 0; i < 3; ++i) {
            bytes memory x = bytes(cfg.custodyXpubs[i]);
            if (x.length != XPUB_LENGTH) {
                revert BadInput("CUSTODY_XPUBS", "an entry is not a 111-character extended key");
            }
            if (bytes4(x) != prefix) {
                revert BadInput("CUSTODY_XPUBS", "public keys only: xpub on Bitcoin mainnet, tpub otherwise");
            }
            for (uint256 k = 0; k < i; ++k) {
                if (keccak256(x) == keccak256(bytes(cfg.custodyXpubs[k]))) {
                    revert BadInput("CUSTODY_XPUBS", "duplicate");
                }
            }
        }
        if (cfg.custodyThreshold < 2 || cfg.custodyThreshold > 3) {
            revert BadInput("CUSTODY_THRESHOLD", "must be 2 or 3 of the three keys");
        }

        _role("BRIDGE_OPERATOR", cfg.operator, p);
        _role("RESERVES_ATTESTER", cfg.attester, p);
        for (uint256 i = 0; i < cfg.pauseGuardians.length; ++i) {
            _role("PAUSE_GUARDIANS", cfg.pauseGuardians[i], p);
        }
        if (bytes(cfg.satsName).length == 0) revert MissingInput("SATS_NAME");
        if (bytes(cfg.satsSymbol).length == 0) revert MissingInput("SATS_SYMBOL");

        // stage 1 must be in place (the plan's order): the vault is the last stage-1 contract before stage 2
        if (planned(p, SLOT_KEYS).code.length == 0) revert BadInput("GOVERNANCE_FILE", "stage 1 is not deployed yet");
    }

    /// An operational key: non-zero, and none of the admin contracts or the deployer.
    function _role(string memory name, address a, Plan memory p) internal pure {
        if (a == address(0)) revert MissingInput(name);
        if (a == p.governor || a == p.multisig || a == p.deployer) {
            revert BadInput(name, "may not be the governor, the multisig or the deployer");
        }
    }

    // ------------------------------------------------------------------ deploy

    function deployPlanned(Plan memory p, Config memory cfg) public returns (Deployed memory d) {
        d.relayMainnet = validate(p, cfg);
        address satsAt = planned(p, SLOT_SATS);
        address bridgeAt = planned(p, SLOT_BRIDGE);

        beginPlanned(p, SLOT_RELAY);
        BtcHeaderRelay relay = d.relayMainnet
            ? new BtcHeaderRelayMainnet(
                cfg.checkpointHeader, cfg.checkpointHeight, cfg.checkpointChainwork, cfg.priorTimestamps
            )
            : new BtcHeaderRelay(
                cfg.checkpointHeader, cfg.checkpointHeight, cfg.checkpointChainwork, cfg.priorTimestamps, true
            );
        DepositRegistry registry = new DepositRegistry(p.governor, cfg.operator);
        ReserveLedger ledger = new ReserveLedger(
            IBtcHeaderRelay(address(relay)),
            ISableSats(satsAt),
            bridgeAt,
            p.governor,
            cfg.attester,
            cfg.maxAttestationAge
        );
        SableSats sats = new SableSats(cfg.satsName, cfg.satsSymbol, bridgeAt);
        SableBridge bridge = new SableBridge(
            IBtcHeaderRelay(address(relay)),
            IDepositRegistry(address(registry)),
            ISableSats(address(sats)),
            IReserveLedger(address(ledger)),
            p.governor,
            cfg.pauseGuardians,
            cfg.params
        );
        vm.stopBroadcast();

        d.relay = address(relay);
        d.registry = address(registry);
        d.ledger = address(ledger);
        d.sats = address(sats);
        d.bridge = address(bridge);
        requirePlanned(p, SLOT_RELAY, d.relay);
        requirePlanned(p, SLOT_REGISTRY, d.registry);
        requirePlanned(p, SLOT_LEDGER, d.ledger);
        requirePlanned(p, SLOT_SATS, d.sats);
        requirePlanned(p, SLOT_BRIDGE, d.bridge);
        check(p, cfg, d);
    }

    function check(Plan memory p, Config memory cfg, Deployed memory d) public view {
        BtcHeaderRelay relay = BtcHeaderRelay(d.relay);
        require(relay.SIGNET_MODE() == !d.relayMainnet, "relay mode");
        require(relay.CHECKPOINT_HASH() == BtcLib.hash256(cfg.checkpointHeader), "relay checkpoint");
        require(relay.CHECKPOINT_HEIGHT() == cfg.checkpointHeight, "relay height");
        require(DepositRegistry(d.registry).GOVERNOR() == p.governor, "registry governor");
        require(DepositRegistry(d.registry).operator() == cfg.operator, "registry operator");
        ReserveLedger ledger = ReserveLedger(d.ledger);
        require(ledger.GOVERNOR() == p.governor && ledger.BRIDGE() == d.bridge, "ledger wiring");
        require(address(ledger.SATS()) == d.sats && address(ledger.RELAY()) == d.relay, "ledger wiring 2");
        require(ledger.attester() == cfg.attester && ledger.maxAttestationAge() == cfg.maxAttestationAge, "ledger");
        SableSats sats = SableSats(d.sats);
        require(sats.BRIDGE() == d.bridge && sats.decimals() == 0, "sats");
        SableBridge bridge = SableBridge(d.bridge);
        require(bridge.GOVERNOR() == p.governor, "bridge governor");
        require(address(bridge.RELAY()) == d.relay && address(bridge.REGISTRY()) == d.registry, "bridge wiring");
        require(address(bridge.SATS()) == d.sats && address(bridge.LEDGER()) == d.ledger, "bridge wiring 2");
        for (uint256 i = 0; i < cfg.pauseGuardians.length; ++i) {
            require(bridge.isPauseGuardian(cfg.pauseGuardians[i]), "pause guardian");
        }
        require(keccak256(abi.encode(bridge.params())) == keccak256(abi.encode(cfg.params)), "bridge params");
    }

    // ------------------------------------------------------------------ output

    function write(Plan memory p, Config memory cfg, Deployed memory d, string memory path) public {
        string memory c = "contracts";
        vm.serializeAddress(c, "BtcHeaderRelay", d.relay);
        vm.serializeAddress(c, "DepositRegistry", d.registry);
        vm.serializeAddress(c, "ReserveLedger", d.ledger);
        vm.serializeAddress(c, "SableSats", d.sats);
        string memory contracts = vm.serializeAddress(c, "SableBridge", d.bridge);

        string memory a = "artifacts";
        string memory artifacts =
            vm.serializeString(a, "BtcHeaderRelay", d.relayMainnet ? "BtcHeaderRelayMainnet" : "BtcHeaderRelay");

        string memory cu = "custody";
        vm.serializeUint(cu, "threshold", cfg.custodyThreshold);
        string memory custody = vm.serializeString(cu, "xpubs", cfg.custodyXpubs);

        string memory bp = "bridgeParams";
        vm.serializeUint(bp, "minConf", cfg.params.minConf);
        vm.serializeUint(bp, "minDepositSats", cfg.params.minDepositSats);
        vm.serializeUint(bp, "perDepositCapSats", cfg.params.perDepositCapSats);
        vm.serializeUint(bp, "mintLimitPer24hSats", cfg.params.mintLimitPer24hSats);
        vm.serializeUint(bp, "globalSupplyCapSats", cfg.params.globalSupplyCapSats);
        vm.serializeUint(bp, "minWithdrawalSats", cfg.params.minWithdrawalSats);
        vm.serializeUint(bp, "payoutSlaSec", cfg.params.payoutSlaSec);
        string memory bridgeParams = vm.serializeUint(bp, "pauseExpirySec", cfg.params.pauseExpirySec);

        string memory pr = "params";
        vm.serializeAddress(pr, "governor", p.governor);
        vm.serializeString(pr, "btcNetwork", cfg.btcNetwork);
        vm.serializeBytes32(pr, "checkpointHash", BtcLib.hash256(cfg.checkpointHeader));
        vm.serializeUint(pr, "checkpointHeight", cfg.checkpointHeight);
        vm.serializeUint(pr, "checkpointChainwork", cfg.checkpointChainwork);
        vm.serializeAddress(pr, "bridgeOperator", cfg.operator);
        vm.serializeAddress(pr, "reservesAttester", cfg.attester);
        vm.serializeAddress(pr, "pauseGuardians", cfg.pauseGuardians);
        vm.serializeUint(pr, "maxAttestationAge", cfg.maxAttestationAge);
        vm.serializeString(pr, "satsName", cfg.satsName);
        vm.serializeString(pr, "satsSymbol", cfg.satsSymbol);
        string memory params = vm.serializeString(pr, "bridge", bridgeParams);

        string memory j = "stage2";
        vm.serializeUint(j, "chainId", block.chainid);
        vm.serializeString(j, "gitCommit", vm.envOr("GIT_COMMIT", string("")));
        vm.serializeString(j, "script", "packages/contracts/script/DeployStage2.s.sol");
        vm.serializeUint(j, "scriptBlock", block.number);
        vm.serializeString(j, "contracts", contracts);
        vm.serializeString(j, "artifacts", artifacts);
        vm.serializeString(j, "custody", custody);
        vm.serializeString(j, "compiler", serializeCompiler());
        string memory out = vm.serializeString(j, "params", params);
        vm.writeJson(out, path);
        console2.log("stage 2 deployment written to", path);
    }

    // ------------------------------------------------------------------ env helpers (missing = refused)

    function _str(string memory name) internal view returns (string memory v) {
        v = vm.envOr(name, string(""));
        if (bytes(v).length == 0) revert MissingInput(name);
    }

    function _bytes(string memory name) internal view returns (bytes memory v) {
        v = vm.envOr(name, bytes(""));
        if (v.length == 0) revert MissingInput(name);
    }

    function _uint(string memory name) internal view returns (uint256 v) {
        if (bytes(vm.envOr(name, string(""))).length == 0) revert MissingInput(name);
        v = vm.envUint(name);
    }

    function _addr(string memory name) internal view returns (address v) {
        v = vm.envOr(name, address(0));
        if (v == address(0)) revert MissingInput(name);
    }

    function _bounded(string memory name, uint256 max) internal view returns (uint256 v) {
        v = _uint(name);
        if (v > max) revert BadInput(name, "out of range for its type");
    }
}
