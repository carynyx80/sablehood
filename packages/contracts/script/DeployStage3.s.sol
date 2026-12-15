// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {console2} from "forge-std/Script.sol";
import {DeployPlan} from "./DeployPlan.sol";
import {SableMultisig} from "../src/gov/SableMultisig.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {IWotsVerifier} from "../src/interfaces/IWotsVerifier.sol";
import {SableRiskConfig} from "../src/perps/SableRiskConfig.sol";
import {SableOracle} from "../src/perps/SableOracle.sol";
import {SablePool} from "../src/perps/SablePool.sol";
import {FeeCollector} from "../src/perps/FeeCollector.sol";
import {SablePerpsCalc} from "../src/perps/SablePerpsCalc.sol";
import {SablePerps} from "../src/perps/SablePerps.sol";
import {SablePerpsViews} from "../src/perps/SablePerpsViews.sol";
import {ISableRiskConfig} from "../src/perps/interfaces/ISableRiskConfig.sol";
import {ISableOracle} from "../src/perps/interfaces/ISableOracle.sol";
import {ISablePool} from "../src/perps/interfaces/ISablePool.sol";
import {IAggregatorV3} from "../src/perps/interfaces/IAggregatorV3.sol";

/// Stage 3 (perps) deployment:
///   SableRiskConfig(GOVERNOR) -> SableOracle(riskConfig, SEQUENCER_FEED) -> SablePool(SATS, riskConfig, LP_NAME,
///   LP_SYMBOL) -> FeeCollector(SATS, GOVERNOR, FEE_RECIPIENT) -> SablePerpsCalc(riskConfig, pool)
///   -> SablePerps(SATS, pool, oracle, riskConfig, calc, feeCollector, WOTS_VERIFIER, MIN_EXECUTION_FEE)
///   -> pool.setPerps(perps) -> SablePerpsViews(perps)
///
/// Everything is an input; nothing (no feed, address or risk parameter) is hard-coded here.
///
/// Required env: SATS (SableSats), WOTS_VERIFIER (stage 1 WotsVerifier), SEQUENCER_FEED (L2 uptime feed, V16),
/// GOVERNOR (SableGovernor), FEE_RECIPIENT, MIN_EXECUTION_FEE (sats), LP_NAME, LP_SYMBOL.
/// PERPS_COLLATERAL (optional): an existing 8-decimal BTC token (e.g. cbBTC) used as the collateral in place of
/// SableSats. Planned mode then does not need stage 2; the deployer's stage 2 nonce slots must have been used up
/// (scripts/deploy/deploy.sh does this with zero-value self-transfers) so every stage 3 address stays on the plan
/// and on the governor's allowlist.
/// SEQUENCER_FEED may be 0x0 only with NO_SEQUENCER_FEED=true (V16: no uptime feed exists on the chain; the
/// oracle then relies on its staleness checks, see SableOracle).
/// MAX_EXECUTION_DELAY_SEC (optional): recorded as a setGlobalParam governor call (bounds 10..3600 s).
/// Optional env: GIT_COMMIT; DEPLOYMENTS_FILE (default ../../deployments/<chainId>.stage3.json, or
/// <chainId>.stage3.local.json on 31337; "-" = do not write); MARKET_COUNT (default 0); CALENDAR_IDS.
///
/// Markets (i = 0 .. MARKET_COUNT-1), all required per market unless marked optional:
///   M<i>_NAME (e.g. "BTC-USD"), M<i>_KIND ("inverse" | "linear"), M<i>_PRIMARY_FEED,
///   M<i>_SECONDARY_FEED (optional; zero only with M<i>_SINGLE_SOURCE=true, V17: OI caps are then halved),
///   linear only: M<i>_BTC_FEED, M<i>_BTC_SECONDARY_FEED (optional), M<i>_STOCK_TOKEN (optional),
///   M<i>_MULTIPLIER_MODE ("none" | "multiply" | "divide"; V14), M<i>_CALENDAR_ID (0 = 24/7);
///   risk parameters (SableRiskConfig bounds apply): M<i>_FEE_BPS, M<i>_MAX_LEVERAGE_X, M<i>_MMR_BPS,
///   M<i>_MAX_DEVIATION_BPS, M<i>_MAX_MOVE_BPS, M<i>_MAX_CLOSE_STALENESS_SEC, M<i>_HEARTBEAT_SEC,
///   M<i>_BTC_HEARTBEAT_SEC, M<i>_GRACE_SEC, M<i>_GAP_BAND_BPS, M<i>_SKEW_SCALE, M<i>_OI_CAP_LONG,
///   M<i>_OI_CAP_SHORT, M<i>_MIN_SIZE, M<i>_PER_BLOCK_NOTIONAL_CAP_SATS.
/// Calendars (for each id in CALENDAR_IDS): CAL<id>_STARTS, CAL<id>_ENDS (comma-separated seconds since Monday
/// 00:00 UTC, end exclusive).
///
/// A market with a zero (or code-less) feed address is refused: the script reverts before broadcasting anything.
///
/// Market listing is a governor action. With GOVERNOR == the broadcaster (testnets), the script lists the
/// markets itself. Otherwise it only validates them and records the exact governor calls
/// (target + calldata) in the deployments file under "governorCalls", for a SableGovernor proposal.
///
/// Planned mode (GOVERNANCE_FILE set; the deploy pipeline, see DeployPlan and docs/deploy.md): GOVERNOR is the
/// SableGovernor and WOTS_VERIFIER the WotsVerifier from the governance file, SATS the planned SableSats (stage 2
/// must be deployed); SATS / WOTS_VERIFIER / GOVERNOR env, if set, must equal them. FEE_RECIPIENT must hold no
/// admin role: it may not be the governor, the multisig, a multisig owner or the deployer. The deployer and its
/// nonce must match the plan and every address must equal the planned one. Markets are never listed by the
/// script in this mode (the governor is a contract): they are recorded as governor calls. Output:
/// <DEPLOYMENTS_OUT_DIR>/<chainId>.stage3.json.
///
///   forge script script/DeployStage3.s.sol --rpc-url $RPC --private-key $KEY [--broadcast --slow]
contract DeployStage3 is DeployPlan {
    struct Market {
        string name;
        ISableRiskConfig.MarketParams params;
        ISableRiskConfig.OracleConfig oracle;
        bool singleSourceOk;
    }

    struct Calendar {
        uint256 id;
        ISableOracle.Session[] sessions;
    }

    struct Config {
        address sats;
        bool externalCollateral;
        bool noSequencerFeed;
        address wotsVerifier;
        address sequencerFeed;
        address governor;
        address feeRecipient;
        uint256 minExecutionFee;
        string lpName;
        string lpSymbol;
        Market[] markets;
        Calendar[] calendars;
        uint256 maxExecutionDelaySec; // 0 = keep the SableRiskConfig default; else recorded as a governor call
    }

    struct Deployed {
        address riskConfig;
        address oracle;
        address pool;
        address feeCollector;
        address calc;
        address perps;
        address views;
        bool marketsListed;
    }

    error ZeroInput(string what);
    error NoCode(string what, address at);
    error BadMarket(uint256 index, string why);
    error OffPlanInput(string what, address given, address planned);
    error FeeRecipientHasRole(string role);

    function run() external returns (Deployed memory d) {
        string memory govFile = vm.envOr("GOVERNANCE_FILE", string(""));
        if (bytes(govFile).length != 0) {
            Plan memory p = readPlan(govFile);
            Config memory pc = readConfigPlanned(p);
            d = deployPlanned(p, pc);
            _write(pc, d, stageFile(deploymentsOutDir(), "stage3"));
            return d;
        }
        Config memory cfg = readConfig();
        d = deploy(cfg);
        string memory path = vm.envOr(
            "DEPLOYMENTS_FILE",
            string.concat(
                "../../deployments/",
                vm.toString(block.chainid),
                block.chainid == 31337 ? ".stage3.local.json" : ".stage3.json"
            )
        );
        if (keccak256(bytes(path)) != keccak256("-")) _write(cfg, d, path);
    }

    // ------------------------------------------------------------------ config

    function readConfig() public view returns (Config memory cfg) {
        cfg.sats = vm.envAddress("SATS");
        cfg.wotsVerifier = vm.envAddress("WOTS_VERIFIER");
        cfg.governor = vm.envAddress("GOVERNOR");
        _readRest(cfg);
    }

    /// Planned config: SATS, WOTS_VERIFIER and GOVERNOR come from the plan (env values, if set, must match).
    function readConfigPlanned(Plan memory p) public view returns (Config memory cfg) {
        address collateral = vm.envOr("PERPS_COLLATERAL", address(0));
        if (collateral != address(0)) {
            cfg.sats = collateral;
            cfg.externalCollateral = true;
        } else {
            cfg.sats = _plannedInput("SATS", planned(p, SLOT_SATS));
        }
        cfg.wotsVerifier = _plannedInput("WOTS_VERIFIER", p.wotsVerifier);
        cfg.governor = _plannedInput("GOVERNOR", p.governor);
        _readRest(cfg);
    }

    function _plannedInput(string memory name, address want) internal view returns (address) {
        address given = vm.envOr(name, address(0));
        if (given != address(0) && given != want) revert OffPlanInput(name, given, want);
        return want;
    }

    function _readRest(Config memory cfg) internal view {
        cfg.sequencerFeed = vm.envAddress("SEQUENCER_FEED");
        cfg.noSequencerFeed = vm.envOr("NO_SEQUENCER_FEED", false);
        cfg.maxExecutionDelaySec = vm.envOr("MAX_EXECUTION_DELAY_SEC", uint256(0));
        cfg.feeRecipient = vm.envAddress("FEE_RECIPIENT");
        cfg.minExecutionFee = vm.envUint("MIN_EXECUTION_FEE");
        cfg.lpName = vm.envString("LP_NAME");
        cfg.lpSymbol = vm.envString("LP_SYMBOL");
        uint256 n = vm.envOr("MARKET_COUNT", uint256(0));
        cfg.markets = new Market[](n);
        for (uint256 i = 0; i < n; i++) {
            cfg.markets[i] = _readMarket(i);
        }
        uint256[] memory ids = vm.envOr("CALENDAR_IDS", ",", new uint256[](0));
        cfg.calendars = new Calendar[](ids.length);
        for (uint256 c = 0; c < ids.length; c++) {
            string memory p = string.concat("CAL", vm.toString(ids[c]), "_");
            uint256[] memory starts = vm.envUint(string.concat(p, "STARTS"), ",");
            uint256[] memory ends = vm.envUint(string.concat(p, "ENDS"), ",");
            require(starts.length == ends.length, "DeployStage3: calendar starts/ends length");
            cfg.calendars[c].id = ids[c];
            cfg.calendars[c].sessions = new ISableOracle.Session[](starts.length);
            for (uint256 k = 0; k < starts.length; k++) {
                cfg.calendars[c].sessions[k] = ISableOracle.Session(uint32(starts[k]), uint32(ends[k]));
            }
        }
    }

    function _readMarket(uint256 i) internal view returns (Market memory m) {
        string memory p = string.concat("M", vm.toString(i), "_");
        m.name = vm.envString(string.concat(p, "NAME"));
        bytes32 kind = keccak256(bytes(vm.envString(string.concat(p, "KIND"))));
        if (kind == keccak256("inverse")) {
            m.oracle.kind = ISableRiskConfig.MarketKind.Inverse;
        } else if (kind == keccak256("linear")) {
            m.oracle.kind = ISableRiskConfig.MarketKind.Linear;
        } else {
            revert BadMarket(i, "M<i>_KIND must be inverse or linear");
        }
        m.oracle.primaryFeed = vm.envAddress(string.concat(p, "PRIMARY_FEED"));
        m.oracle.secondaryFeed = vm.envOr(string.concat(p, "SECONDARY_FEED"), address(0));
        m.singleSourceOk = vm.envOr(string.concat(p, "SINGLE_SOURCE"), false);
        if (m.oracle.kind == ISableRiskConfig.MarketKind.Linear) {
            m.oracle.btcFeed = vm.envAddress(string.concat(p, "BTC_FEED"));
            m.oracle.btcSecondaryFeed = vm.envOr(string.concat(p, "BTC_SECONDARY_FEED"), address(0));
            m.oracle.stockToken = vm.envOr(string.concat(p, "STOCK_TOKEN"), address(0));
            bytes32 mode = keccak256(bytes(vm.envString(string.concat(p, "MULTIPLIER_MODE"))));
            if (mode == keccak256("none")) m.oracle.multiplierMode = ISableRiskConfig.MultiplierMode.None;
            else if (mode == keccak256("multiply")) m.oracle.multiplierMode = ISableRiskConfig.MultiplierMode.Multiply;
            else if (mode == keccak256("divide")) m.oracle.multiplierMode = ISableRiskConfig.MultiplierMode.Divide;
            else revert BadMarket(i, "M<i>_MULTIPLIER_MODE must be none, multiply or divide");
        }
        m.oracle.calendarId = vm.envUint(string.concat(p, "CALENDAR_ID"));
        m.params = _readParams(p);
    }

    function _readParams(string memory p) internal view returns (ISableRiskConfig.MarketParams memory r) {
        r.feeBps = vm.envUint(string.concat(p, "FEE_BPS"));
        r.maxLeverageX = vm.envUint(string.concat(p, "MAX_LEVERAGE_X"));
        r.mmrBps = vm.envUint(string.concat(p, "MMR_BPS"));
        r.maxDeviationBps = vm.envUint(string.concat(p, "MAX_DEVIATION_BPS"));
        r.maxMoveBps = vm.envUint(string.concat(p, "MAX_MOVE_BPS"));
        r.maxCloseStalenessSec = vm.envUint(string.concat(p, "MAX_CLOSE_STALENESS_SEC"));
        r.heartbeatSec = vm.envUint(string.concat(p, "HEARTBEAT_SEC"));
        r.btcHeartbeatSec = vm.envUint(string.concat(p, "BTC_HEARTBEAT_SEC"));
        r.graceSec = vm.envUint(string.concat(p, "GRACE_SEC"));
        r.gapBandBps = vm.envUint(string.concat(p, "GAP_BAND_BPS"));
        r.skewScale = vm.envUint(string.concat(p, "SKEW_SCALE"));
        r.oiCapLong = vm.envUint(string.concat(p, "OI_CAP_LONG"));
        r.oiCapShort = vm.envUint(string.concat(p, "OI_CAP_SHORT"));
        r.minSize = vm.envUint(string.concat(p, "MIN_SIZE"));
        r.perBlockNotionalCapSats = vm.envUint(string.concat(p, "PER_BLOCK_NOTIONAL_CAP_SATS"));
    }

    // ------------------------------------------------------------------ deploy

    /// Validates everything first (no broadcast happens if any input is refused), then deploys.
    function deploy(Config memory cfg) public returns (Deployed memory d) {
        _validate(cfg);
        vm.startBroadcast();
        d = _deployContracts(cfg);
        _check(cfg, d);
    }

    /// Planned stage 3: inputs checked against the plan, nonce checked before the first `new`, addresses after.
    function deployPlanned(Plan memory p, Config memory cfg) public returns (Deployed memory d) {
        _validate(cfg);
        validatePlanned(p, cfg);
        beginPlanned(p, SLOT_RISK);
        d = _deployContracts(cfg);
        requirePlanned(p, SLOT_RISK, d.riskConfig);
        requirePlanned(p, SLOT_ORACLE, d.oracle);
        requirePlanned(p, SLOT_POOL, d.pool);
        requirePlanned(p, SLOT_FEE_COLLECTOR, d.feeCollector);
        requirePlanned(p, SLOT_CALC, d.calc);
        requirePlanned(p, SLOT_PERPS, d.perps);
        requirePlanned(p, SLOT_VIEWS, d.views);
        _check(cfg, d);
        require(!d.marketsListed, "planned stage 3 never lists markets itself");
        require(FeeCollector(d.feeCollector).recipient() == cfg.feeRecipient, "fee recipient");
    }

    /// The planned inputs, and FEE_RECIPIENT holding no admin role.
    function validatePlanned(Plan memory p, Config memory cfg) public view {
        if (cfg.governor != p.governor) revert OffPlanInput("GOVERNOR", cfg.governor, p.governor);
        if (cfg.wotsVerifier != p.wotsVerifier) revert OffPlanInput("WOTS_VERIFIER", cfg.wotsVerifier, p.wotsVerifier);
        if (cfg.externalCollateral) {
            if (IERC20Metadata(cfg.sats).decimals() != 8) revert ZeroInput("PERPS_COLLATERAL with 8 decimals");
        } else {
            address satsAt = planned(p, SLOT_SATS);
            if (cfg.sats != satsAt) revert OffPlanInput("SATS", cfg.sats, satsAt);
            if (planned(p, SLOT_BRIDGE).code.length == 0) {
                revert NoCode("SableBridge (stage 2 not deployed)", planned(p, SLOT_BRIDGE));
            }
        }
        address r = cfg.feeRecipient;
        if (r == p.governor) revert FeeRecipientHasRole("governor");
        if (r == p.multisig) revert FeeRecipientHasRole("multisig");
        if (r == p.deployer) revert FeeRecipientHasRole("deployer");
        if (SableMultisig(payable(p.multisig)).isOwner(r)) revert FeeRecipientHasRole("multisig owner");
    }

    /// Continues an open broadcast: deploys and wires everything, then stops broadcasting.
    function _deployContracts(Config memory cfg) internal returns (Deployed memory d) {
        (, address broadcaster,) = vm.readCallers();
        SableRiskConfig rc = new SableRiskConfig(cfg.governor);
        SableOracle oracle = new SableOracle(rc, IAggregatorV3(cfg.sequencerFeed));
        SablePool pool = new SablePool(IERC20(cfg.sats), rc, cfg.lpName, cfg.lpSymbol);
        FeeCollector fc = new FeeCollector(IERC20(cfg.sats), cfg.governor, cfg.feeRecipient);
        SablePerpsCalc calc = new SablePerpsCalc(rc, pool);
        SablePerps perps = new SablePerps(
            IERC20(cfg.sats),
            ISablePool(address(pool)),
            oracle,
            rc,
            calc,
            address(fc),
            IWotsVerifier(cfg.wotsVerifier),
            cfg.minExecutionFee
        );
        pool.setPerps(address(perps));
        SablePerpsViews views = new SablePerpsViews(perps);
        d.marketsListed = broadcaster == cfg.governor;
        if (d.marketsListed) {
            for (uint256 c = 0; c < cfg.calendars.length; c++) {
                oracle.setCalendar(cfg.calendars[c].id, cfg.calendars[c].sessions);
            }
            for (uint256 i = 0; i < cfg.markets.length; i++) {
                rc.addMarket(_name(cfg.markets[i].name), cfg.markets[i].params, cfg.markets[i].oracle);
            }
            if (cfg.maxExecutionDelaySec != 0) {
                rc.setGlobalParam(ISableRiskConfig.GlobalParam.MaxExecutionDelaySec, cfg.maxExecutionDelaySec);
            }
        }
        vm.stopBroadcast();

        d.riskConfig = address(rc);
        d.oracle = address(oracle);
        d.pool = address(pool);
        d.feeCollector = address(fc);
        d.calc = address(calc);
        d.perps = address(perps);
        d.views = address(views);
    }

    function _validate(Config memory cfg) internal view {
        _requireCode("SATS", cfg.sats);
        _requireCode("WOTS_VERIFIER", cfg.wotsVerifier);
        if (cfg.noSequencerFeed) {
            if (cfg.sequencerFeed != address(0)) revert ZeroInput("SEQUENCER_FEED must be 0x0 with NO_SEQUENCER_FEED");
        } else {
            _requireCode("SEQUENCER_FEED", cfg.sequencerFeed);
        }
        if (cfg.governor == address(0)) revert ZeroInput("GOVERNOR");
        if (cfg.feeRecipient == address(0)) revert ZeroInput("FEE_RECIPIENT");
        if (cfg.minExecutionFee == 0) revert ZeroInput("MIN_EXECUTION_FEE");
        if (cfg.maxExecutionDelaySec != 0) {
            require(
                cfg.maxExecutionDelaySec >= 10 && cfg.maxExecutionDelaySec <= 3600, "MAX_EXECUTION_DELAY_SEC 10..3600"
            );
        }
        if (bytes(cfg.lpName).length == 0) revert ZeroInput("LP_NAME");
        if (bytes(cfg.lpSymbol).length == 0) revert ZeroInput("LP_SYMBOL");
        for (uint256 i = 0; i < cfg.markets.length; i++) {
            _validateMarket(i, cfg.markets[i], cfg.calendars);
        }
    }

    /// Refuses a market whose feeds are zero or have no code, and a missing secondary without explicit opt-in.
    function _validateMarket(uint256 i, Market memory m, Calendar[] memory cals) internal view {
        if (bytes(m.name).length == 0 || bytes(m.name).length > 32) revert BadMarket(i, "name empty or > 32 bytes");
        ISableRiskConfig.OracleConfig memory o = m.oracle;
        if (o.primaryFeed == address(0)) revert BadMarket(i, "zero primary feed");
        if (o.primaryFeed.code.length == 0) revert BadMarket(i, "primary feed has no code");
        if (o.secondaryFeed == address(0)) {
            if (!m.singleSourceOk) revert BadMarket(i, "zero secondary feed (set M<i>_SINGLE_SOURCE=true to accept)");
        } else if (o.secondaryFeed.code.length == 0) {
            revert BadMarket(i, "secondary feed has no code");
        }
        if (o.kind == ISableRiskConfig.MarketKind.Linear) {
            if (o.btcFeed == address(0)) revert BadMarket(i, "zero BTC feed");
            if (o.btcFeed.code.length == 0) revert BadMarket(i, "BTC feed has no code");
            if (o.btcSecondaryFeed != address(0) && o.btcSecondaryFeed.code.length == 0) {
                revert BadMarket(i, "BTC secondary feed has no code");
            }
            if (o.multiplierMode != ISableRiskConfig.MultiplierMode.None) {
                if (o.stockToken == address(0) || o.stockToken.code.length == 0) {
                    revert BadMarket(i, "multiplier mode needs a stock token with code");
                }
            }
        }
        if (o.calendarId != 0) {
            bool found;
            for (uint256 c = 0; c < cals.length; c++) {
                if (cals[c].id == o.calendarId) found = true;
            }
            if (!found) revert BadMarket(i, "calendar id not in CALENDAR_IDS");
        }
    }

    function _requireCode(string memory what, address a) internal view {
        if (a == address(0)) revert ZeroInput(what);
        if (a.code.length == 0) revert NoCode(what, a);
    }

    function _check(Config memory cfg, Deployed memory d) internal view {
        SablePerps perps = SablePerps(d.perps);
        require(address(perps.sats()) == cfg.sats, "perps sats");
        require(address(perps.pool()) == d.pool && SablePool(d.pool).perps() == d.perps, "pool <-> perps");
        require(address(perps.oracle()) == d.oracle && address(perps.riskConfig()) == d.riskConfig, "perps wiring");
        require(address(perps.calc()) == d.calc && perps.feeCollector() == d.feeCollector, "perps wiring 2");
        require(address(perps.verifier()) == cfg.wotsVerifier, "perps verifier");
        require(perps.minExecutionFee() == cfg.minExecutionFee, "min execution fee");
        require(SableRiskConfig(d.riskConfig).governor() == cfg.governor, "governor");
        require(address(SablePerpsViews(d.views).perps()) == d.perps, "views");
        if (d.marketsListed) {
            require(SableRiskConfig(d.riskConfig).marketCount() == cfg.markets.length, "markets listed");
        }
    }

    function _name(string memory s) internal pure returns (bytes32 r) {
        bytes memory b = bytes(s);
        assembly {
            r := mload(add(b, 32))
        }
    }

    // ------------------------------------------------------------------ output

    function _write(Config memory cfg, Deployed memory d, string memory path) internal {
        string memory c = "contracts";
        vm.serializeAddress(c, "SableRiskConfig", d.riskConfig);
        vm.serializeAddress(c, "SableOracle", d.oracle);
        vm.serializeAddress(c, "SablePool", d.pool);
        vm.serializeAddress(c, "FeeCollector", d.feeCollector);
        vm.serializeAddress(c, "SablePerpsCalc", d.calc);
        vm.serializeAddress(c, "SablePerps", d.perps);
        string memory contracts = vm.serializeAddress(c, "SablePerpsViews", d.views);

        string memory p = "params";
        vm.serializeAddress(p, "sats", cfg.sats);
        vm.serializeBool(p, "externalCollateral", cfg.externalCollateral);
        vm.serializeAddress(p, "wotsVerifier", cfg.wotsVerifier);
        vm.serializeAddress(p, "sequencerFeed", cfg.sequencerFeed);
        vm.serializeAddress(p, "governor", cfg.governor);
        vm.serializeAddress(p, "feeRecipient", cfg.feeRecipient);
        vm.serializeUint(p, "minExecutionFee", cfg.minExecutionFee);
        vm.serializeString(p, "lpName", cfg.lpName);
        string memory params = vm.serializeString(p, "lpSymbol", cfg.lpSymbol);

        // governor calls (executed already when marketsListed; otherwise to be proposed)
        uint256 extra = cfg.maxExecutionDelaySec == 0 ? 0 : 1;
        uint256 n = cfg.calendars.length + cfg.markets.length + extra;
        string[] memory calls = new string[](n);
        for (uint256 i = 0; i < cfg.calendars.length; i++) {
            calls[i] = _call(
                d.oracle, abi.encodeCall(SableOracle.setCalendar, (cfg.calendars[i].id, cfg.calendars[i].sessions))
            );
        }
        for (uint256 i = 0; i < cfg.markets.length; i++) {
            Market memory m = cfg.markets[i];
            calls[cfg.calendars.length + i] =
                _call(d.riskConfig, abi.encodeCall(SableRiskConfig.addMarket, (_name(m.name), m.params, m.oracle)));
        }
        if (extra == 1) {
            calls[n - 1] = _call(
                d.riskConfig,
                abi.encodeCall(
                    SableRiskConfig.setGlobalParam,
                    (ISableRiskConfig.GlobalParam.MaxExecutionDelaySec, cfg.maxExecutionDelaySec)
                )
            );
        }

        string memory compiler = serializeCompiler();

        string memory j = "deployment";
        vm.serializeUint(j, "chainId", block.chainid);
        vm.serializeString(j, "gitCommit", vm.envOr("GIT_COMMIT", string("")));
        vm.serializeString(j, "script", "packages/contracts/script/DeployStage3.s.sol");
        vm.serializeUint(j, "scriptBlock", block.number);
        vm.serializeString(j, "contracts", contracts);
        vm.serializeString(j, "compiler", compiler);
        vm.serializeString(j, "params", params);
        vm.serializeBool(j, "marketsListed", d.marketsListed);
        string memory out = vm.serializeString(j, "governorCalls", calls);
        vm.writeJson(out, path);
        console2.log("deployment written to", path);
    }

    function _call(address target, bytes memory data) internal pure returns (string memory) {
        return string.concat("{\"target\":\"", vm.toString(target), "\",\"data\":\"", vm.toString(data), "\"}");
    }
}
