// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {BtcLib} from "./BtcLib.sol";
import {IBridgeLiabilities, IBtcHeaderRelay, IDepositRegistry, IReserveLedger, ISableSats} from "./IBtcBridge.sol";

/// @title SableBridge
/// @notice Custodial BTC -> SableSats bridge with on-chain SPV checks. Sats are minted only for a
///         Bitcoin output proven (header chain + Merkle inclusion + confirmations) to pay a registered
///         deposit script, each (txid, vout) once, within caps, a rolling rate limit and a healthy
///         reserve. Withdrawals burn sats on request and are proven paid on Bitcoin afterwards.
/// @dev No function can mint except `proveDeposit` / `mintQueued` against a proven deposit (B1).
///      Payout and refund proofs count only for transactions whose every input spends a reserve output
///      (a registered deposit script or a declared reserve script), so `Paid` / `Refunded` always means
///      the sats left the reserve the ledger attests to.
///      The pause guardians can only stop minting and new withdrawal requests, temporarily.
///      Unpausing and every parameter change are governor-only and bounded.
contract SableBridge is ReentrancyGuard, IBridgeLiabilities {
    // ------------------------------------------------------------------ types

    enum DepositState {
        None,
        Minted,
        Queued,
        OverCap,
        Refunded
    }

    enum WithdrawalState {
        None,
        Pending,
        Paid
    }

    /// @notice Why a proven deposit was queued instead of minted (first failing condition).
    enum MintBlocker {
        None,
        Paused,
        WithdrawalOverdue,
        RateLimit,
        SupplyCap,
        ReserveUnhealthy
    }

    struct Deposit {
        address account;
        uint64 sats;
        uint32 vout;
        DepositState state;
        bytes32 txid;
        bytes32 blockHash;
    }

    struct Withdrawal {
        address account;
        uint64 sats;
        uint64 maxFeeSats;
        uint64 requestedAt;
        WithdrawalState state;
        bytes32 scriptKeccak;
        bytes32 paidTxid;
        bytes script;
    }

    struct Refund {
        uint64 maxFeeSats;
        bytes32 scriptKeccak;
        bytes32 paidTxid;
        bytes script;
    }

    /// @notice Governor-adjustable risk parameters ([DEFAULT] values and bounds: packages/config/src/risk.ts).
    struct Params {
        uint32 minConf;
        uint64 minDepositSats;
        uint64 perDepositCapSats;
        uint64 mintLimitPer24hSats;
        uint64 globalSupplyCapSats;
        uint64 minWithdrawalSats;
        uint32 payoutSlaSec;
        uint32 pauseExpirySec;
    }

    // ------------------------------------------------------------------ bounds (risk.ts `bridge`)

    uint256 public constant MIN_CONF_MIN = 3;
    uint256 public constant MIN_CONF_MAX = 100;
    uint256 public constant MIN_DEPOSIT_MIN = 546;
    uint256 public constant MIN_DEPOSIT_MAX = 1_000_000;
    uint256 public constant PER_DEPOSIT_CAP_MIN = 100_000;
    uint256 public constant SATS_MAX = 2_100_000_000_000_000;
    uint256 public constant MINT_LIMIT_MIN = 1_000_000;
    uint256 public constant SUPPLY_CAP_MIN = 1_000_000;
    uint256 public constant MIN_WITHDRAWAL_MIN = 546;
    uint256 public constant MIN_WITHDRAWAL_MAX = 10_000_000;
    uint256 public constant PAYOUT_SLA_MIN = 1 hours;
    uint256 public constant PAYOUT_SLA_MAX = 7 days;
    uint256 public constant PAUSE_EXPIRY_MIN = 1 days;
    uint256 public constant PAUSE_EXPIRY_MAX = 30 days;

    uint256 public constant RATE_WINDOW = 24 hours;
    uint256 public constant MAX_PROOF_DEPTH = 24;
    uint256 public constant MAX_PAYOUT_BATCH = 64;
    uint256 public constant MAX_CURSOR_STEPS = 256;
    /// @dev distinct previous transactions a payout or refund proof may carry (one per funding tx spent)
    uint256 public constant MAX_PREV_TXS = 64;

    // ------------------------------------------------------------------ immutables

    IBtcHeaderRelay public immutable RELAY;
    IDepositRegistry public immutable REGISTRY;
    ISableSats public immutable SATS;
    IReserveLedger public immutable LEDGER;
    address public immutable GOVERNOR;

    // ------------------------------------------------------------------ state

    Params internal _params;

    mapping(address => bool) public isPauseGuardian;
    uint64 public pausedUntil;

    /// @dev token bucket: capacity = mintLimitPer24hSats / 2, refilled linearly over RATE_WINDOW,
    ///      so any 24 h window mints at most capacity + capacity = mintLimitPer24hSats (B2).
    uint256 public bucketLevel;
    uint256 public bucketUpdatedAt;

    uint256 public depositCount;
    mapping(uint256 => Deposit) internal _deposits;
    /// @dev keccak256(txid, vout) => deposit id (0 = never proven)
    mapping(bytes32 => uint256) public depositIdOf;
    mapping(uint256 => Refund) internal _refunds;

    uint256 public withdrawalCount;
    mapping(uint256 => Withdrawal) internal _withdrawals;
    /// @dev oldest withdrawal id that may still be Pending (every id below it is Paid)
    uint256 public withdrawalCursor = 1;
    /// @dev keccak256(txid, vout) of Bitcoin outputs already used to prove a payout or refund
    mapping(bytes32 => bool) public payoutOutputUsed;

    uint256 public totalMinted;
    uint256 public totalBurned;
    uint256 public unpaidWithdrawalSats;
    uint256 public queuedSats;
    uint256 public overCapUnrefundedSats;

    // ------------------------------------------------------------------ events

    event Deposited(address indexed account, bytes32 indexed txid, uint32 vout, uint256 sats, bytes32 blockHash);
    event DepositRecorded(
        uint256 indexed id, address indexed account, bytes32 indexed txid, uint32 vout, uint256 sats, bytes32 blockHash
    );
    event DepositQueued(uint256 indexed id, address indexed account, uint256 sats, MintBlocker reason);
    event QueuedDepositMinted(uint256 indexed id, address indexed account, uint256 sats);
    event DepositOverCap(uint256 indexed id, address indexed account, uint256 sats);
    event RefundRequested(uint256 indexed depositId, address indexed account, bytes script, uint64 maxFeeSats);
    event DepositRefunded(uint256 indexed depositId, bytes32 indexed txid, uint32 vout, uint256 paidSats);
    event WithdrawalRequested(
        uint256 indexed id, address indexed account, bytes script, uint64 sats, uint64 maxFeeSats
    );
    event WithdrawalPaid(uint256 indexed id, bytes32 indexed txid, uint32 vout, uint256 paidSats);
    event PausedBy(address indexed by, uint256 until);
    event Unpaused(address indexed by);
    event PauseGuardianSet(address indexed guardian, bool enabled);
    event ParamsChanged(Params previous, Params current);

    // ------------------------------------------------------------------ errors

    error OnlyGovernor();
    error OnlyPauseGuardian();
    error ZeroAddress();
    error WiringMismatch();
    error ParamOutOfBounds(uint256 which);
    error InsufficientConfirmations(uint256 have, uint256 need);
    error Tx64Bytes();
    error ProofTooLong();
    error InvalidMerkleProof();
    error VoutOutOfRange();
    error NotP2WSH();
    error ScriptNotRegistered(bytes32 scriptHash);
    error AlreadyProven(uint256 depositId);
    error BelowMinDeposit(uint256 sats, uint256 min);
    error NotQueued();
    error MintBlocked(MintBlocker reason);
    error BridgePaused();
    error AlreadyPaused();
    error BadWithdrawalScript();
    error BelowMinWithdrawal();
    error FeeTooHigh();
    error LengthMismatch();
    error BadBatchSize();
    error VoutsNotIncreasing();
    error NotPending(uint256 id);
    error ScriptMismatch(uint256 id);
    error Underpaid(uint256 id, uint256 paid, uint256 min);
    error OutputAlreadyUsed();
    error NotDepositor();
    error NotOverCap();
    error RefundAlreadySet();
    error RefundNotSet();
    error BadPrevTxCount();
    error PrevTxMissing(uint256 input);
    error InputNotReserve(uint256 input);

    // ------------------------------------------------------------------ construction

    /// @param relay BtcHeaderRelay (mainnet: BtcHeaderRelayMainnet)
    /// @param registry DepositRegistry
    /// @param sats SableSats whose BRIDGE is this contract's (precomputed) address
    /// @param ledger ReserveLedger whose BRIDGE is this contract's (precomputed) address
    /// @param governor SableGovernor executor address (sole caller of unpause / parameter changes)
    /// @param pauseGuardians initial 1-of-n pause keys
    /// @param initialParams initial parameters, each within its bounds
    constructor(
        IBtcHeaderRelay relay,
        IDepositRegistry registry,
        ISableSats sats,
        IReserveLedger ledger,
        address governor,
        address[] memory pauseGuardians,
        Params memory initialParams
    ) {
        if (
            address(relay) == address(0) || address(registry) == address(0) || address(sats) == address(0)
                || address(ledger) == address(0) || governor == address(0)
        ) revert ZeroAddress();
        if (sats.BRIDGE() != address(this) || ledger.BRIDGE() != address(this)) revert WiringMismatch();
        RELAY = relay;
        REGISTRY = registry;
        SATS = sats;
        LEDGER = ledger;
        GOVERNOR = governor;
        for (uint256 i = 0; i < pauseGuardians.length; ++i) {
            if (pauseGuardians[i] == address(0)) revert ZeroAddress();
            isPauseGuardian[pauseGuardians[i]] = true;
            emit PauseGuardianSet(pauseGuardians[i], true);
        }
        _checkParams(initialParams);
        emit ParamsChanged(_params, initialParams);
        _params = initialParams;
        bucketLevel = initialParams.mintLimitPer24hSats / 2;
        bucketUpdatedAt = block.timestamp;
    }

    modifier onlyGovernor() {
        if (msg.sender != GOVERNOR) revert OnlyGovernor();
        _;
    }

    // ------------------------------------------------------------------ deposits

    /// @notice Prove a Bitcoin output paying a registered deposit script and mint (or queue) its value.
    /// @param blockHash header hash (internal byte order) of the block containing the tx
    /// @param rawTx stripped (non-witness) serialization of the transaction
    /// @param merkleProof sibling hashes from leaf to root (<= 24)
    /// @param txIndex position of the tx in the block
    /// @param vout output index paying the deposit script
    /// @return id deposit id
    function proveDeposit(
        bytes32 blockHash,
        bytes calldata rawTx,
        bytes32[] calldata merkleProof,
        uint256 txIndex,
        uint32 vout
    ) external nonReentrant returns (uint256 id) {
        // 1. confirmations, 2. txid + Merkle inclusion (64-byte txs and over-deep proofs rejected),
        // stripped-serialization parse
        (bytes memory raw, bytes32 txid, BtcLib.TxOutput[] memory outs) =
            _provenTx(blockHash, rawTx, merkleProof, txIndex);
        id = _recordDeposit(raw, txid, outs, vout, blockHash);
    }

    function _recordDeposit(
        bytes memory raw,
        bytes32 txid,
        BtcLib.TxOutput[] memory outs,
        uint32 vout,
        bytes32 blockHash
    ) internal returns (uint256 id) {
        // 3. output must be P2WSH to a registered script
        if (vout >= outs.length) revert VoutOutOfRange();
        (bool isWsh, bytes32 scriptHash) = BtcLib.p2wshHash(raw, outs[vout]);
        if (!isWsh) revert NotP2WSH();
        address account = REGISTRY.accountOf(scriptHash);
        if (account == address(0)) revert ScriptNotRegistered(scriptHash);
        uint64 value = outs[vout].value;
        // 4. each (txid, vout) only once
        bytes32 key = keccak256(abi.encode(txid, vout));
        if (depositIdOf[key] != 0) revert AlreadyProven(depositIdOf[key]);
        // 5. minimum; over-cap is recorded but never minted
        if (value < _params.minDepositSats) revert BelowMinDeposit(value, _params.minDepositSats);

        id = ++depositCount;
        depositIdOf[key] = id;
        Deposit storage d = _deposits[id];
        d.account = account;
        d.sats = value;
        d.vout = vout;
        d.txid = txid;
        d.blockHash = blockHash;
        emit DepositRecorded(id, account, txid, vout, value, blockHash);

        if (value > _params.perDepositCapSats) {
            d.state = DepositState.OverCap;
            overCapUnrefundedSats += value;
            emit DepositOverCap(id, account, value);
            return id;
        }
        // 6./7. rate limit, supply cap, reserve health (plus pause and overdue payouts) -> queue
        MintBlocker reason = _mintBlocker(value);
        if (reason != MintBlocker.None) {
            d.state = DepositState.Queued;
            queuedSats += value;
            emit DepositQueued(id, account, value, reason);
            return id;
        }
        // 8. mint
        _mint(d);
    }

    /// @notice Mint a queued deposit once nothing blocks minting. Anyone may call.
    function mintQueued(uint256 id) external nonReentrant {
        Deposit storage d = _deposits[id];
        if (d.state != DepositState.Queued) revert NotQueued();
        MintBlocker reason = _mintBlocker(d.sats);
        if (reason != MintBlocker.None) revert MintBlocked(reason);
        queuedSats -= d.sats;
        _mint(d);
        emit QueuedDepositMinted(id, d.account, d.sats);
    }

    function _mint(Deposit storage d) internal {
        uint256 value = d.sats;
        bucketLevel = availableMintCapacity() - value;
        bucketUpdatedAt = block.timestamp;
        d.state = DepositState.Minted;
        totalMinted += value;
        SATS.mint(d.account, value);
        emit Deposited(d.account, d.txid, d.vout, value, d.blockHash);
    }

    /// @notice First condition that currently prevents minting `value` sats (None if minting is allowed).
    function mintBlocker(uint256 value) external view returns (MintBlocker) {
        return _mintBlocker(value);
    }

    function _mintBlocker(uint256 value) internal view returns (MintBlocker) {
        if (paused()) return MintBlocker.Paused;
        if (anyOverdue()) return MintBlocker.WithdrawalOverdue;
        if (value > availableMintCapacity()) return MintBlocker.RateLimit;
        if (SATS.totalSupply() + value > _params.globalSupplyCapSats) return MintBlocker.SupplyCap;
        if (!LEDGER.reserveHealthy()) return MintBlocker.ReserveUnhealthy;
        return MintBlocker.None;
    }

    /// @notice Sats mintable right now under the rolling limit (token bucket level after refill).
    function availableMintCapacity() public view returns (uint256) {
        uint256 cap = uint256(_params.mintLimitPer24hSats) / 2;
        uint256 level = bucketLevel + ((block.timestamp - bucketUpdatedAt) * cap) / RATE_WINDOW;
        return level > cap ? cap : level;
    }

    /// @notice Largest deposit that could mint now (rate limit and supply cap; ignores pause/reserve).
    function mintHeadroom() external view returns (uint256) {
        uint256 bucket = availableMintCapacity();
        uint256 supply = SATS.totalSupply();
        uint256 capRoom = supply >= _params.globalSupplyCapSats ? 0 : _params.globalSupplyCapSats - supply;
        return bucket < capRoom ? bucket : capRoom;
    }

    // ------------------------------------------------------------------ over-cap refunds

    /// @notice Depositor of an over-cap deposit sets (once) the Bitcoin script to refund to.
    function setRefundScript(uint256 depositId, bytes calldata btcScript, uint64 maxFeeSats) external {
        Deposit storage d = _deposits[depositId];
        if (d.account != msg.sender) revert NotDepositor();
        if (d.state != DepositState.OverCap) revert NotOverCap();
        Refund storage r = _refunds[depositId];
        if (r.scriptKeccak != bytes32(0)) revert RefundAlreadySet();
        if (!BtcLib.isWithdrawalScript(btcScript)) revert BadWithdrawalScript();
        if (maxFeeSats >= d.sats) revert FeeTooHigh();
        r.script = btcScript;
        r.scriptKeccak = keccak256(btcScript);
        r.maxFeeSats = maxFeeSats;
        emit RefundRequested(depositId, msg.sender, btcScript, maxFeeSats);
    }

    /// @notice Prove the custodians refunded an over-cap deposit on Bitcoin. Anyone may call.
    /// @param prevTxs stripped serializations of the transactions whose outputs the refund tx spends
    ///        (each distinct one once, any order); every input must spend a reserve output
    function proveRefund(
        uint256 depositId,
        bytes32 blockHash,
        bytes calldata rawTx,
        bytes32[] calldata merkleProof,
        uint256 txIndex,
        uint32 vout,
        bytes[] calldata prevTxs
    ) external nonReentrant {
        if (_deposits[depositId].state != DepositState.OverCap) revert NotOverCap();
        if (_refunds[depositId].scriptKeccak == bytes32(0)) revert RefundNotSet();
        (bytes memory raw, bytes32 txid, BtcLib.TxOutput[] memory outs) =
            _provenReserveTx(blockHash, rawTx, merkleProof, txIndex, prevTxs);
        _refundOne(depositId, raw, txid, vout, outs);
    }

    function _refundOne(uint256 depositId, bytes memory raw, bytes32 txid, uint32 vout, BtcLib.TxOutput[] memory outs)
        internal
    {
        Deposit storage d = _deposits[depositId];
        Refund storage r = _refunds[depositId];
        if (vout >= outs.length) revert VoutOutOfRange();
        _useOutput(txid, vout);
        if (BtcLib.scriptKeccak(raw, outs[vout]) != r.scriptKeccak) revert ScriptMismatch(depositId);
        uint256 minPaid = uint256(d.sats) - r.maxFeeSats;
        if (outs[vout].value < minPaid) revert Underpaid(depositId, outs[vout].value, minPaid);
        d.state = DepositState.Refunded;
        r.paidTxid = txid;
        overCapUnrefundedSats -= d.sats;
        emit DepositRefunded(depositId, txid, vout, outs[vout].value);
    }

    // ------------------------------------------------------------------ withdrawals

    /// @notice Burn `sats` and record a withdrawal to `btcScript` (P2WPKH, P2WSH, P2TR, P2PKH or P2SH).
    ///         The user receives `sats - actualFee` on Bitcoin with actualFee <= maxFeeSats.
    function requestWithdrawal(bytes calldata btcScript, uint64 sats, uint64 maxFeeSats)
        external
        nonReentrant
        returns (uint256 id)
    {
        if (paused()) revert BridgePaused();
        if (!BtcLib.isWithdrawalScript(btcScript)) revert BadWithdrawalScript();
        if (sats < _params.minWithdrawalSats) revert BelowMinWithdrawal();
        if (maxFeeSats >= sats) revert FeeTooHigh();
        SATS.burn(msg.sender, sats);
        totalBurned += sats;
        unpaidWithdrawalSats += sats;
        id = ++withdrawalCount;
        Withdrawal storage w = _withdrawals[id];
        w.account = msg.sender;
        w.sats = sats;
        w.maxFeeSats = maxFeeSats;
        w.requestedAt = uint64(block.timestamp);
        w.state = WithdrawalState.Pending;
        w.scriptKeccak = keccak256(btcScript);
        w.script = btcScript;
        emit WithdrawalRequested(id, msg.sender, btcScript, sats, maxFeeSats);
    }

    /// @notice Prove one Bitcoin transaction pays the given withdrawals: output `vouts[i]` pays exactly
    ///         the script of `ids[i]` at least `sats - maxFeeSats`. `vouts` must be strictly increasing.
    ///         Every input of the transaction must spend a reserve output (registered deposit script or
    ///         declared reserve script), shown by `prevTxs`. Works while paused. Anyone may call.
    /// @param prevTxs stripped serializations of the transactions whose outputs the payout tx spends
    ///        (each distinct one once, any order, at most MAX_PREV_TXS)
    function provePayout(
        uint256[] calldata ids,
        bytes32 blockHash,
        bytes calldata rawTx,
        bytes32[] calldata merkleProof,
        uint256 txIndex,
        uint32[] calldata vouts,
        bytes[] calldata prevTxs
    ) external nonReentrant {
        if (ids.length != vouts.length) revert LengthMismatch();
        if (ids.length == 0 || ids.length > MAX_PAYOUT_BATCH) revert BadBatchSize();
        (bytes memory raw, bytes32 txid, BtcLib.TxOutput[] memory outs) =
            _provenReserveTx(blockHash, rawTx, merkleProof, txIndex, prevTxs);
        _payAll(ids, vouts, raw, txid, outs);
        _advanceCursor(MAX_CURSOR_STEPS);
    }

    function _payAll(
        uint256[] calldata ids,
        uint32[] calldata vouts,
        bytes memory raw,
        bytes32 txid,
        BtcLib.TxOutput[] memory outs
    ) internal {
        for (uint256 i = 0; i < ids.length; ++i) {
            uint32 v = vouts[i];
            if (i > 0 && v <= vouts[i - 1]) revert VoutsNotIncreasing();
            if (v >= outs.length) revert VoutOutOfRange();
            _payOne(ids[i], raw, txid, v, outs[v]);
        }
    }

    function _payOne(uint256 id, bytes memory raw, bytes32 txid, uint32 v, BtcLib.TxOutput memory o) internal {
        _useOutput(txid, v);
        Withdrawal storage w = _withdrawals[id];
        if (w.state != WithdrawalState.Pending) revert NotPending(id);
        if (BtcLib.scriptKeccak(raw, o) != w.scriptKeccak) revert ScriptMismatch(id);
        uint256 minPaid = uint256(w.sats) - w.maxFeeSats;
        if (o.value < minPaid) revert Underpaid(id, o.value, minPaid);
        w.state = WithdrawalState.Paid;
        w.paidTxid = txid;
        unpaidWithdrawalSats -= w.sats;
        emit WithdrawalPaid(id, txid, v, o.value);
    }

    /// @notice Move the oldest-pending cursor past paid withdrawals (bounded). Anyone may call.
    function syncWithdrawalCursor(uint256 maxSteps) external {
        _advanceCursor(maxSteps);
    }

    function _advanceCursor(uint256 maxSteps) internal {
        uint256 c = withdrawalCursor;
        uint256 end = withdrawalCount;
        for (uint256 i = 0; i < maxSteps && c <= end && _withdrawals[c].state == WithdrawalState.Paid; ++i) {
            ++c;
        }
        withdrawalCursor = c;
    }

    /// @notice True if any withdrawal is Pending for longer than the payout SLA. While true, deposits are
    ///         still recorded but queued instead of minted. Conservative (true) if more than
    ///         MAX_CURSOR_STEPS paid withdrawals sit ahead of the cursor until it is synced.
    function anyOverdue() public view returns (bool) {
        uint256 c = withdrawalCursor;
        uint256 end = withdrawalCount;
        for (uint256 i = 0; i < MAX_CURSOR_STEPS; ++i) {
            if (c > end) return false;
            Withdrawal storage w = _withdrawals[c];
            if (w.state == WithdrawalState.Pending) {
                return block.timestamp > uint256(w.requestedAt) + _params.payoutSlaSec;
            }
            ++c;
        }
        return c <= end;
    }

    function isOverdue(uint256 id) external view returns (bool) {
        Withdrawal storage w = _withdrawals[id];
        return w.state == WithdrawalState.Pending && block.timestamp > uint256(w.requestedAt) + _params.payoutSlaSec;
    }

    // ------------------------------------------------------------------ shared proof plumbing

    function _provenTx(bytes32 blockHash, bytes calldata rawTx, bytes32[] calldata merkleProof, uint256 txIndex)
        internal
        view
        returns (bytes memory raw, bytes32 txid, BtcLib.TxOutput[] memory outs)
    {
        uint256 conf = RELAY.confirmations(blockHash);
        if (conf < _params.minConf) revert InsufficientConfirmations(conf, _params.minConf);
        if (rawTx.length == 64) revert Tx64Bytes();
        if (merkleProof.length > MAX_PROOF_DEPTH) revert ProofTooLong();
        raw = rawTx;
        txid = BtcLib.hash256(raw);
        if (!BtcLib.verifyMerkle(txid, merkleProof, txIndex, RELAY.merkleRootOf(blockHash))) {
            revert InvalidMerkleProof();
        }
        outs = BtcLib.parseTx(raw);
    }

    /// @dev `_provenTx` plus `_requireReserveFunded`: a confirmed transaction that spends only reserve outputs.
    function _provenReserveTx(
        bytes32 blockHash,
        bytes calldata rawTx,
        bytes32[] calldata merkleProof,
        uint256 txIndex,
        bytes[] calldata prevTxs
    ) internal view returns (bytes memory raw, bytes32 txid, BtcLib.TxOutput[] memory outs) {
        (raw, txid, outs) = _provenTx(blockHash, rawTx, merkleProof, txIndex);
        _requireReserveFunded(raw, prevTxs);
    }

    /// @dev Every input of `raw` must spend an output of one of `prevTxs` (matched by txid = sha256d of the
    ///      stripped bytes, so the bytes are exactly the spent transaction) whose script is a reserve script:
    ///      P2WSH to a DepositRegistry script, or a script declared in ReserveLedger. The proven tx is
    ///      confirmed, so its inputs existed on Bitcoin; the previous transactions need no inclusion proof.
    function _requireReserveFunded(bytes memory raw, bytes[] calldata prevTxs) internal view {
        uint256 m = prevTxs.length;
        if (m == 0 || m > MAX_PREV_TXS) revert BadPrevTxCount();
        bytes[] memory prev = new bytes[](m);
        bytes32[] memory prevIds = new bytes32[](m);
        BtcLib.TxOutput[][] memory parsed = new BtcLib.TxOutput[][](m);
        for (uint256 j = 0; j < m; ++j) {
            prev[j] = prevTxs[j];
            prevIds[j] = BtcLib.hash256(prev[j]);
        }
        BtcLib.TxInput[] memory ins = BtcLib.parseInputs(raw);
        for (uint256 i = 0; i < ins.length; ++i) {
            uint256 j = 0;
            while (j < m && prevIds[j] != ins[i].prevTxid) ++j;
            if (j == m) revert PrevTxMissing(i);
            // parseTx never returns an empty list (zero outputs revert), so length 0 means "not parsed yet"
            if (parsed[j].length == 0) parsed[j] = BtcLib.parseTx(prev[j]);
            uint32 pv = ins[i].prevVout;
            if (pv >= parsed[j].length || !_isReserveOutput(prev[j], parsed[j][pv])) revert InputNotReserve(i);
        }
    }

    function _isReserveOutput(bytes memory raw, BtcLib.TxOutput memory o) internal view returns (bool) {
        (bool isWsh, bytes32 scriptHash) = BtcLib.p2wshHash(raw, o);
        if (isWsh && REGISTRY.accountOf(scriptHash) != address(0)) return true;
        return LEDGER.isReserveScript(BtcLib.scriptKeccak(raw, o));
    }

    function _useOutput(bytes32 txid, uint32 vout) internal {
        bytes32 key = keccak256(abi.encode(txid, vout));
        if (payoutOutputUsed[key]) revert OutputAlreadyUsed();
        payoutOutputUsed[key] = true;
    }

    // ------------------------------------------------------------------ pause

    function paused() public view returns (bool) {
        return block.timestamp < pausedUntil;
    }

    /// @notice A pause guardian stops minting and new withdrawal requests until it expires
    ///         (pauseExpirySec) or the governor unpauses. Cannot extend an active pause.
    function pause() external {
        if (!isPauseGuardian[msg.sender]) revert OnlyPauseGuardian();
        if (paused()) revert AlreadyPaused();
        uint256 until = block.timestamp + _params.pauseExpirySec;
        // casting to uint64 is safe: a timestamp plus at most 30 days
        // forge-lint: disable-next-line(unsafe-typecast)
        pausedUntil = uint64(until);
        emit PausedBy(msg.sender, until);
    }

    /// @notice Governor pauses or renews a pause for pauseExpirySec from now.
    function renewPause() external onlyGovernor {
        uint256 until = block.timestamp + _params.pauseExpirySec;
        // casting to uint64 is safe: a timestamp plus at most 30 days
        // forge-lint: disable-next-line(unsafe-typecast)
        pausedUntil = uint64(until);
        emit PausedBy(msg.sender, until);
    }

    function unpause() external onlyGovernor {
        pausedUntil = 0;
        emit Unpaused(msg.sender);
    }

    function setPauseGuardian(address guardian, bool enabled) external onlyGovernor {
        if (guardian == address(0)) revert ZeroAddress();
        isPauseGuardian[guardian] = enabled;
        emit PauseGuardianSet(guardian, enabled);
    }

    // ------------------------------------------------------------------ parameters

    function setParams(Params calldata newParams) external onlyGovernor {
        _checkParams(newParams);
        // settle the bucket at the old rate before the capacity changes
        uint256 level = availableMintCapacity();
        uint256 newCap = uint256(newParams.mintLimitPer24hSats) / 2;
        bucketLevel = level > newCap ? newCap : level;
        bucketUpdatedAt = block.timestamp;
        emit ParamsChanged(_params, newParams);
        _params = newParams;
    }

    function _checkParams(Params memory p) internal pure {
        if (p.minConf < MIN_CONF_MIN || p.minConf > MIN_CONF_MAX) revert ParamOutOfBounds(0);
        if (p.minDepositSats < MIN_DEPOSIT_MIN || p.minDepositSats > MIN_DEPOSIT_MAX) revert ParamOutOfBounds(1);
        if (p.perDepositCapSats < PER_DEPOSIT_CAP_MIN || p.perDepositCapSats > SATS_MAX) revert ParamOutOfBounds(2);
        if (p.mintLimitPer24hSats < MINT_LIMIT_MIN || p.mintLimitPer24hSats > SATS_MAX) revert ParamOutOfBounds(3);
        if (p.globalSupplyCapSats < SUPPLY_CAP_MIN || p.globalSupplyCapSats > SATS_MAX) revert ParamOutOfBounds(4);
        if (p.minWithdrawalSats < MIN_WITHDRAWAL_MIN || p.minWithdrawalSats > MIN_WITHDRAWAL_MAX) {
            revert ParamOutOfBounds(5);
        }
        if (p.payoutSlaSec < PAYOUT_SLA_MIN || p.payoutSlaSec > PAYOUT_SLA_MAX) revert ParamOutOfBounds(6);
        if (p.pauseExpirySec < PAUSE_EXPIRY_MIN || p.pauseExpirySec > PAUSE_EXPIRY_MAX) revert ParamOutOfBounds(7);
        // cross-parameter: a deposit under the cap must be mintable by a full bucket, and above the minimum
        if (p.minDepositSats > p.perDepositCapSats) revert ParamOutOfBounds(8);
        if (p.perDepositCapSats > p.mintLimitPer24hSats / 2) revert ParamOutOfBounds(9);
    }

    // ------------------------------------------------------------------ views

    function params() external view returns (Params memory) {
        return _params;
    }

    function minConf() external view returns (uint256) {
        return _params.minConf;
    }

    function getDeposit(uint256 id) external view returns (Deposit memory) {
        return _deposits[id];
    }

    function getRefund(uint256 depositId) external view returns (Refund memory) {
        return _refunds[depositId];
    }

    function getWithdrawal(uint256 id) external view returns (Withdrawal memory) {
        return _withdrawals[id];
    }

    function depositIdFor(bytes32 txid, uint32 vout) external view returns (uint256) {
        return depositIdOf[keccak256(abi.encode(txid, vout))];
    }
}
