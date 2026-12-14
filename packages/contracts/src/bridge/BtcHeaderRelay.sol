// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {BtcLib} from "./BtcLib.sol";
import {IBtcHeaderRelay} from "./IBtcBridge.sol";

/// @title BtcHeaderRelay
/// @notice Permissionless Bitcoin header chain. Initialised once with a checkpoint at a retarget
///         boundary; anyone may submit headers that extend any stored header. For each header the
///         relay checks the parent link, `nBits` (same as the parent inside an epoch, recomputed as
///         Bitcoin Core does at every 2016-block boundary), proof of work against the decoded target,
///         and timestamp > median of the previous 11. The best chain is the one with the most
///         cumulative work; a height -> hash index of the best chain is rewritten on reorgs.
/// @dev `SIGNET_MODE` (immutable) skips only the expected-nBits (retarget) rule and widens the PoW
///      limit so signet/regtest headers can be relayed in staging. Proof of work against each header's
///      own nBits is still required. Mainnet deployments use BtcHeaderRelayMainnet, which hard-codes
///      the flag to false. There is no admin and no upgrade path.
contract BtcHeaderRelay is IBtcHeaderRelay {
    struct HeaderInfo {
        bytes32 parent;
        bytes32 merkleRoot;
        uint128 chainwork;
        uint32 height;
        uint32 timestamp;
        uint32 bits;
        /// @dev timestamp of the first block of this header's retarget epoch
        uint32 epochStart;
    }

    uint256 public constant MTP_WINDOW = 11;
    /// @notice Widest target accepted in SIGNET_MODE (regtest's limit, 2^255 - 1).
    uint256 public constant TESTNET_POW_LIMIT = (uint256(1) << 255) - 1;

    bool public immutable SIGNET_MODE;
    uint256 public immutable POW_LIMIT;
    bytes32 public immutable CHECKPOINT_HASH;
    uint256 public immutable CHECKPOINT_HEIGHT;

    mapping(bytes32 => HeaderInfo) internal _headers;
    mapping(uint256 => bytes32) internal _bestAt;
    /// @dev timestamps of up to 10 ancestors of the checkpoint, oldest first (for median-time-past)
    uint32[] internal _priorTimestamps;
    bytes32 public bestTip;

    event HeaderStored(bytes32 indexed blockHash, uint256 indexed height, bytes32 parent);
    event NewBestTip(bytes32 indexed blockHash, uint256 indexed height, uint256 chainwork);
    event Reorg(bytes32 indexed oldTip, bytes32 indexed newTip, uint256 forkHeight);

    error BadCheckpoint();
    error BadHeadersLength();
    error UnknownParent(bytes32 parent);
    error BrokenLink(uint256 index);
    error WrongBits(uint256 height, uint32 bits, uint32 expected);
    error InsufficientWork(bytes32 blockHash);
    error TimestampNotAboveMedian(uint256 height);
    error ChainworkOverflow();
    error UnknownBlock(bytes32 blockHash);

    /// @param checkpointHeader 80-byte header at a retarget boundary (height % 2016 == 0)
    /// @param checkpointHeight its height
    /// @param checkpointChainwork cumulative chainwork including the checkpoint block
    /// @param priorTimestamps timestamps of the 10 blocks before the checkpoint, oldest first
    ///        (exactly 10 in mainnet mode; fewer allowed in SIGNET_MODE for chains starting near genesis)
    /// @param signetMode see contract notes; must be false on mainnet
    constructor(
        bytes memory checkpointHeader,
        uint256 checkpointHeight,
        uint256 checkpointChainwork,
        uint32[] memory priorTimestamps,
        bool signetMode
    ) {
        if (checkpointHeader.length != BtcLib.HEADER_SIZE) revert BadCheckpoint();
        if (checkpointHeight % BtcLib.RETARGET_INTERVAL != 0 || checkpointHeight > type(uint32).max) {
            revert BadCheckpoint();
        }
        if (checkpointChainwork == 0 || checkpointChainwork > type(uint128).max) revert BadCheckpoint();
        if (signetMode ? priorTimestamps.length > 10 : priorTimestamps.length != 10) revert BadCheckpoint();
        uint256 powLimit = signetMode ? TESTNET_POW_LIMIT : BtcLib.MAINNET_POW_LIMIT;
        bytes32 hash = BtcLib.hash256(checkpointHeader);
        uint32 bits = BtcLib.headerBits(checkpointHeader);
        if (BtcLib.hashToUint(hash) > BtcLib.targetFromBits(bits, powLimit)) revert BadCheckpoint();
        if (checkpointChainwork < BtcLib.work(bits)) revert BadCheckpoint();

        SIGNET_MODE = signetMode;
        POW_LIMIT = powLimit;
        CHECKPOINT_HASH = hash;
        CHECKPOINT_HEIGHT = checkpointHeight;
        uint32 ts = BtcLib.headerTimestamp(checkpointHeader);
        _headers[hash] = HeaderInfo({
            parent: BtcLib.headerPrevHash(checkpointHeader),
            merkleRoot: BtcLib.headerMerkleRoot(checkpointHeader),
            // casts are safe: both values were range-checked above
            // forge-lint: disable-next-line(unsafe-typecast)
            chainwork: uint128(checkpointChainwork),
            // forge-lint: disable-next-line(unsafe-typecast)
            height: uint32(checkpointHeight),
            timestamp: ts,
            bits: bits,
            epochStart: ts
        });
        for (uint256 i = 0; i < priorTimestamps.length; ++i) {
            _priorTimestamps.push(priorTimestamps[i]);
        }
        _bestAt[checkpointHeight] = hash;
        bestTip = hash;
        emit HeaderStored(hash, checkpointHeight, BtcLib.headerPrevHash(checkpointHeader));
        emit NewBestTip(hash, checkpointHeight, checkpointChainwork);
    }

    // ------------------------------------------------------------------ submission

    /// @notice Submit one or more consecutive 80-byte headers. The first must extend a stored header.
    ///         Already-stored headers in the batch are skipped. Anyone may call.
    function submitHeaders(bytes calldata headers) external {
        uint256 len = headers.length;
        if (len == 0 || len % BtcLib.HEADER_SIZE != 0) revert BadHeadersLength();
        uint256 n = len / BtcLib.HEADER_SIZE;

        bytes32 parentHash = bytes32(headers[4:36]);
        HeaderInfo memory parent = _headers[parentHash];
        if (parent.chainwork == 0) revert UnknownParent(parentHash);
        (uint32[11] memory window, uint256 count) = _ancestorTimestamps(parentHash);

        for (uint256 i = 0; i < n; ++i) {
            bytes memory h = headers[i * BtcLib.HEADER_SIZE:(i + 1) * BtcLib.HEADER_SIZE];
            if (i > 0 && BtcLib.headerPrevHash(h) != parentHash) revert BrokenLink(i);
            bytes32 hash = BtcLib.hash256(h);
            HeaderInfo memory info = _headers[hash];
            if (info.chainwork == 0) {
                info = _validate(h, hash, parentHash, parent, window, count);
                _headers[hash] = info;
                emit HeaderStored(hash, info.height, parentHash);
            }
            count = _push(window, count, info.timestamp);
            parent = info;
            parentHash = hash;
        }

        if (parent.chainwork > _headers[bestTip].chainwork) _setBest(parentHash, parent.height, parent.chainwork);
    }

    function _validate(
        bytes memory h,
        bytes32 hash,
        bytes32 parentHash,
        HeaderInfo memory parent,
        uint32[11] memory window,
        uint256 count
    ) internal view returns (HeaderInfo memory info) {
        uint256 height = uint256(parent.height) + 1;
        if (height > type(uint32).max) revert ChainworkOverflow();
        uint32 bits = BtcLib.headerBits(h);
        if (!SIGNET_MODE) {
            uint32 expected = height % BtcLib.RETARGET_INTERVAL == 0
                ? BtcLib.retarget(parent.bits, parent.epochStart, parent.timestamp, POW_LIMIT)
                : parent.bits;
            if (bits != expected) revert WrongBits(height, bits, expected);
        }
        uint256 target = BtcLib.targetFromBits(bits, POW_LIMIT);
        if (BtcLib.hashToUint(hash) > target) revert InsufficientWork(hash);
        uint32 ts = BtcLib.headerTimestamp(h);
        if (ts <= _median(window, count)) revert TimestampNotAboveMedian(height);
        uint256 cw = uint256(parent.chainwork) + BtcLib.work(bits);
        if (cw > type(uint128).max) revert ChainworkOverflow();
        info = HeaderInfo({
            parent: parentHash,
            merkleRoot: BtcLib.headerMerkleRoot(h),
            // casts are safe: cw <= type(uint128).max and height <= type(uint32).max were checked
            // forge-lint: disable-next-line(unsafe-typecast)
            chainwork: uint128(cw),
            // forge-lint: disable-next-line(unsafe-typecast)
            height: uint32(height),
            timestamp: ts,
            bits: bits,
            epochStart: height % BtcLib.RETARGET_INTERVAL == 0 ? ts : parent.epochStart
        });
    }

    /// @dev Rewrites the best-chain index from `tip` back to the fork point. Heights above the old best
    ///      height are always rewritten (entries there may be stale from an earlier, abandoned chain);
    ///      at or below it the walk stops at the first height whose entry already matches.
    function _setBest(bytes32 tip, uint256 tipHeight, uint256 chainwork) internal {
        bytes32 oldTip = bestTip;
        uint256 oldHeight = _headers[oldTip].height;
        bytes32 h = tip;
        uint256 ht = tipHeight;
        while (true) {
            if (ht <= oldHeight && _bestAt[ht] == h) break;
            _bestAt[ht] = h;
            if (h == CHECKPOINT_HASH) break;
            h = _headers[h].parent;
            --ht;
        }
        bestTip = tip;
        if (_bestAt[oldHeight] != oldTip || oldHeight > tipHeight) emit Reorg(oldTip, tip, ht);
        emit NewBestTip(tip, tipHeight, chainwork);
    }

    // ------------------------------------------------------------------ median-time-past ring

    /// @dev Up to 11 timestamps ending at `hash`, oldest first (walks stored parents, then the
    ///      checkpoint's prior timestamps).
    function _ancestorTimestamps(bytes32 hash) internal view returns (uint32[11] memory w, uint256 count) {
        uint32[11] memory rev;
        bytes32 h = hash;
        while (count < MTP_WINDOW) {
            rev[count++] = _headers[h].timestamp;
            if (h == CHECKPOINT_HASH) {
                uint256 j = _priorTimestamps.length;
                while (j > 0 && count < MTP_WINDOW) {
                    rev[count++] = _priorTimestamps[--j];
                }
                break;
            }
            h = _headers[h].parent;
        }
        for (uint256 i = 0; i < count; ++i) {
            w[i] = rev[count - 1 - i];
        }
    }

    function _push(uint32[11] memory w, uint256 count, uint32 ts) internal pure returns (uint256) {
        if (count < MTP_WINDOW) {
            w[count] = ts;
            return count + 1;
        }
        for (uint256 i = 1; i < MTP_WINDOW; ++i) {
            w[i - 1] = w[i];
        }
        w[MTP_WINDOW - 1] = ts;
        return count;
    }

    function _median(uint32[11] memory w, uint256 count) internal pure returns (uint32) {
        uint32[11] memory s;
        for (uint256 i = 0; i < count; ++i) {
            uint32 v = w[i];
            uint256 j = i;
            while (j > 0 && s[j - 1] > v) {
                s[j] = s[j - 1];
                --j;
            }
            s[j] = v;
        }
        return s[count / 2];
    }

    // ------------------------------------------------------------------ views

    /// @notice bestHeight - height + 1 if `blockHash` is on the best chain, else 0.
    function confirmations(bytes32 blockHash) external view returns (uint256) {
        HeaderInfo storage info = _headers[blockHash];
        if (info.chainwork == 0) return 0;
        uint256 best = _headers[bestTip].height;
        uint256 ht = info.height;
        if (ht > best || _bestAt[ht] != blockHash) return 0;
        return best - ht + 1;
    }

    function isKnown(bytes32 blockHash) external view returns (bool) {
        return _headers[blockHash].chainwork != 0;
    }

    function isInBestChain(bytes32 blockHash) public view returns (bool) {
        HeaderInfo storage info = _headers[blockHash];
        return info.chainwork != 0 && info.height <= _headers[bestTip].height && _bestAt[info.height] == blockHash;
    }

    function merkleRootOf(bytes32 blockHash) external view returns (bytes32) {
        HeaderInfo storage info = _headers[blockHash];
        if (info.chainwork == 0) revert UnknownBlock(blockHash);
        return info.merkleRoot;
    }

    function heightOf(bytes32 blockHash) external view returns (uint256) {
        HeaderInfo storage info = _headers[blockHash];
        if (info.chainwork == 0) revert UnknownBlock(blockHash);
        return info.height;
    }

    function getHeader(bytes32 blockHash) external view returns (HeaderInfo memory) {
        return _headers[blockHash];
    }

    function bestHeight() external view returns (uint256) {
        return _headers[bestTip].height;
    }

    function bestChainwork() external view returns (uint256) {
        return _headers[bestTip].chainwork;
    }

    /// @notice Best-chain block hash at `height` (zero if above the tip or below the checkpoint).
    function blockHashAt(uint256 height) external view returns (bytes32) {
        if (height > _headers[bestTip].height || height < CHECKPOINT_HEIGHT) return bytes32(0);
        return _bestAt[height];
    }

    /// @notice Median of the 11 timestamps ending at `blockHash` (the floor a child's timestamp must exceed).
    function medianTimePast(bytes32 blockHash) external view returns (uint32) {
        if (_headers[blockHash].chainwork == 0) revert UnknownBlock(blockHash);
        (uint32[11] memory w, uint256 count) = _ancestorTimestamps(blockHash);
        return _median(w, count);
    }

    function checkpointPriorTimestamps() external view returns (uint32[] memory) {
        return _priorTimestamps;
    }
}

/// @title BtcHeaderRelayMainnet
/// @notice The only relay deployed on mainnet: SIGNET_MODE is hard-coded to false in this bytecode,
///         so a mainnet deployment cannot enable the testnet shortcut by a constructor argument.
contract BtcHeaderRelayMainnet is BtcHeaderRelay {
    constructor(
        bytes memory checkpointHeader,
        uint256 checkpointHeight,
        uint256 checkpointChainwork,
        uint32[] memory priorTimestamps
    ) BtcHeaderRelay(checkpointHeader, checkpointHeight, checkpointChainwork, priorTimestamps, false) {}
}
