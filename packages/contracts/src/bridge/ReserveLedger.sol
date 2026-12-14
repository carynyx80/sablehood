// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IBtcHeaderRelay, IBridgeLiabilities, IReserveLedger, ISableSats} from "./IBtcBridge.sol";

/// @title ReserveLedger
/// @notice Records proof-of-reserves attestations posted by the reserves job and the declared
///         reserve scripts (custodian change / consolidation). `reserveHealthy()` gates minting.
/// @dev An attestation is a claim about Bitcoin UTXOs. The contract checks that the attested block is
///      real (on the relay's best chain with enough confirmations) and fresh, but cannot check UTXO
///      inclusion; the UTXO list behind `utxoSetRoot` is published off-chain for anyone to recompute.
contract ReserveLedger is IReserveLedger {
    struct Attestation {
        uint64 btcHeight;
        uint64 attestedAt;
        bytes32 blockHash;
        uint256 totalSats;
        bytes32 utxoSetRoot;
    }

    uint256 public constant MIN_MAX_ATTESTATION_AGE = 10 minutes;
    uint256 public constant MAX_MAX_ATTESTATION_AGE = 24 hours;

    IBtcHeaderRelay public immutable RELAY;
    ISableSats public immutable SATS;
    address public immutable BRIDGE;
    address public immutable GOVERNOR;

    address public attester;
    uint256 public maxAttestationAge;
    Attestation internal _latest;
    uint256 public attestationCount;

    mapping(bytes32 => bool) public isReserveScript;
    uint256 public reserveScriptCount;

    event Attested(
        uint256 indexed id, uint256 btcHeight, bytes32 indexed blockHash, uint256 totalSats, bytes32 utxoSetRoot
    );
    event ReserveScriptAdded(bytes32 indexed scriptKeccak, bytes script, string descriptor);
    event AttesterChanged(address indexed previous, address indexed attester);
    event MaxAttestationAgeChanged(uint256 previous, uint256 value);

    error OnlyGovernor();
    error OnlyAttester();
    error ZeroAddress();
    error OutOfBounds();
    error UnknownBlock();
    error HeightMismatch();
    error HeightNotIncreasing();
    error EmptyScript();
    error ScriptAlreadyDeclared();

    /// @param relay BtcHeaderRelay
    /// @param sats SableSats
    /// @param bridge SableBridge (precomputed address; the bridge checks that BRIDGE == itself)
    /// @param governor SableGovernor (or its executor)
    /// @param attester_ reserves job key
    /// @param maxAttestationAge_ seconds, within [10 min, 24 h] ([DEFAULT] 2 h)
    constructor(
        IBtcHeaderRelay relay,
        ISableSats sats,
        address bridge,
        address governor,
        address attester_,
        uint256 maxAttestationAge_
    ) {
        if (
            address(relay) == address(0) || address(sats) == address(0) || bridge == address(0)
                || governor == address(0) || attester_ == address(0)
        ) revert ZeroAddress();
        if (maxAttestationAge_ < MIN_MAX_ATTESTATION_AGE || maxAttestationAge_ > MAX_MAX_ATTESTATION_AGE) {
            revert OutOfBounds();
        }
        RELAY = relay;
        SATS = sats;
        BRIDGE = bridge;
        GOVERNOR = governor;
        attester = attester_;
        maxAttestationAge = maxAttestationAge_;
        emit AttesterChanged(address(0), attester_);
        emit MaxAttestationAgeChanged(0, maxAttestationAge_);
    }

    modifier onlyGovernor() {
        if (msg.sender != GOVERNOR) revert OnlyGovernor();
        _;
    }

    /// @notice Post an attestation. `blockHash` must be a relay-known header at `btcHeight`; heights
    ///         must not go backwards.
    function attest(uint256 btcHeight, bytes32 blockHash, uint256 totalSats, bytes32 utxoSetRoot) external {
        if (msg.sender != attester) revert OnlyAttester();
        if (!RELAY.isKnown(blockHash)) revert UnknownBlock();
        if (RELAY.heightOf(blockHash) != btcHeight) revert HeightMismatch();
        if (attestationCount != 0 && btcHeight < _latest.btcHeight) revert HeightNotIncreasing();
        _latest = Attestation({
            // casting to uint64 is safe: btcHeight equals a relay height, which is stored as uint32
            // forge-lint: disable-next-line(unsafe-typecast)
            btcHeight: uint64(btcHeight),
            // forge-lint: disable-next-line(unsafe-typecast)
            attestedAt: uint64(block.timestamp),
            blockHash: blockHash,
            totalSats: totalSats,
            utxoSetRoot: utxoSetRoot
        });
        uint256 id = ++attestationCount;
        emit Attested(id, btcHeight, blockHash, totalSats, utxoSetRoot);
    }

    /// @notice Declare a custodian reserve script (change / consolidation) with its descriptor.
    function addReserveScript(bytes calldata script, string calldata descriptor) external onlyGovernor {
        if (script.length == 0) revert EmptyScript();
        bytes32 k = keccak256(script);
        if (isReserveScript[k]) revert ScriptAlreadyDeclared();
        isReserveScript[k] = true;
        ++reserveScriptCount;
        emit ReserveScriptAdded(k, script, descriptor);
    }

    function setAttester(address attester_) external onlyGovernor {
        if (attester_ == address(0)) revert ZeroAddress();
        emit AttesterChanged(attester, attester_);
        attester = attester_;
    }

    function setMaxAttestationAge(uint256 value) external onlyGovernor {
        if (value < MIN_MAX_ATTESTATION_AGE || value > MAX_MAX_ATTESTATION_AGE) revert OutOfBounds();
        emit MaxAttestationAgeChanged(maxAttestationAge, value);
        maxAttestationAge = value;
    }

    function latestAttestation() external view returns (Attestation memory) {
        return _latest;
    }

    /// @notice Sats the reserve must cover: SableSats supply + withdrawals burned but not yet paid.
    function liabilities() public view returns (uint256) {
        return SATS.totalSupply() + IBridgeLiabilities(BRIDGE).unpaidWithdrawalSats();
    }

    /// @notice Individual conditions of `reserveHealthy()`, for UIs and monitoring.
    function reserveStatus()
        public
        view
        returns (bool exists, bool covered, bool confirmed, bool fresh, uint256 attestedSats, uint256 owedSats)
    {
        exists = attestationCount != 0;
        attestedSats = _latest.totalSats;
        owedSats = liabilities();
        covered = attestedSats >= owedSats;
        confirmed = exists && RELAY.confirmations(_latest.blockHash) >= IBridgeLiabilities(BRIDGE).minConf();
        fresh = exists && block.timestamp - _latest.attestedAt <= maxAttestationAge;
    }

    /// @notice True iff (a) attested sats >= supply + unpaid withdrawals, (b) the attested block is on
    ///         the relay's best chain with >= minConf confirmations and (c) the attestation is fresh.
    function reserveHealthy() external view returns (bool) {
        (bool exists, bool covered, bool confirmed, bool fresh,,) = reserveStatus();
        return exists && covered && confirmed && fresh;
    }
}
