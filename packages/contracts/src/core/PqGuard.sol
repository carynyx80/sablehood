// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IWotsVerifier} from "../interfaces/IWotsVerifier.sol";

/// @title PqGuard
/// @notice Root / one-time-leaf / exit logic of Appendix Q7.2-Q7.3 (section 4.2), shared by SableVault and the
///         margin accounts of SablePerps. All state-changing logic is internal; the only external call is
///         `verifier.verify` on the immutable verifier.
/// @dev Inheritors pass their three digest tags (withdraw / rotate / cancel) to the constructor and wire their own
///      external entry points to the internal functions. Hooks:
///        - `_beforeExitExecute(account, exit)`: runs after the time checks and before any state change in
///          `_executeExit` (SablePerps: "no open positions").
///        - `_payOutExit(account, to)`: moves the account's assets out after it is closed and its root retired
///          (SableVault: best-effort transfer of every token in the set).
///      See docs/pqguard-integration.md.
abstract contract PqGuard {
    uint32 public constant LEAVES = 1024;
    uint64 public constant EXIT_DELAY = 14 days;
    uint64 public constant EXIT_WINDOW = 7 days;

    /// KeyUsed action codes.
    uint8 internal constant ACTION_WITHDRAW = 1;
    uint8 internal constant ACTION_ROTATE_OLD = 2;
    uint8 internal constant ACTION_ROTATE_NEW = 3;
    uint8 internal constant ACTION_CANCEL = 4;

    /// exitState codes.
    uint8 internal constant EXIT_NONE = 0;
    uint8 internal constant EXIT_LOCKED = 1;
    uint8 internal constant EXIT_OPEN = 2;
    uint8 internal constant EXIT_EXPIRED = 3;

    /// Immutable WOTS+ verifier (never read from the router).
    IWotsVerifier public immutable verifier;

    bytes32 private immutable _withdrawTag;
    bytes32 private immutable _rotateTag;
    bytes32 private immutable _cancelTag;

    /// Pending iff unlockAt != 0.
    struct Exit {
        address to;
        uint64 nonce;
        uint64 unlockAt;
        uint64 expiresAt;
    }

    /// account => current root (0 = none)
    mapping(address => bytes32) public rootOf;
    /// root => the one account that ever registered it
    mapping(bytes32 => address) public rootOwner;
    /// retired roots can never be used again
    mapping(bytes32 => bool) public rootRetired;
    /// set by an executed exit; closed accounts can't set a root or deposit
    mapping(address => bool) public closed;
    /// 1024-bit used-leaf bitmap per root
    mapping(bytes32 => uint256[4]) internal _used;
    mapping(address => Exit) public pendingExit;
    /// last issued exit nonce per account
    mapping(address => uint64) public exitNonce;

    event RootSet(address indexed account, bytes32 indexed root);
    event RootRotated(address indexed account, bytes32 indexed oldRoot, bytes32 indexed newRoot);
    event RootRetired(address indexed account, bytes32 indexed root);
    /// action: 1 withdraw, 2 rotate-old, 3 rotate-new, 4 cancel
    event KeyUsed(bytes32 indexed root, uint32 leaf, uint8 action);
    event ExitRequested(address indexed account, uint64 indexed nonce, address to, uint64 unlockAt, uint64 expiresAt);
    event ExitCancelled(address indexed account, uint64 indexed nonce, uint32 leaf, bool wasPending);
    event ExitExecuted(address indexed account, uint64 indexed nonce, address to);

    error ZeroRoot();
    error RootAlreadySet();
    error RootUnavailable(bytes32 root);
    error NoRoot();
    error AccountClosed();
    error LeafOutOfRange(uint32 leaf);
    error KeyAlreadyUsed(bytes32 root, uint32 leaf);
    error BadSignature();
    error ZeroAddress();
    error NoPendingExit();
    error ExitLocked(uint64 unlockAt);
    error ExitExpired(uint64 expiresAt);

    constructor(IWotsVerifier verifier_, bytes32 withdrawTag_, bytes32 rotateTag_, bytes32 cancelTag_) {
        if (address(verifier_) == address(0)) revert ZeroAddress();
        verifier = verifier_;
        _withdrawTag = withdrawTag_;
        _rotateTag = rotateTag_;
        _cancelTag = cancelTag_;
    }

    // ------------------------------------------------------------------ views

    function isUsed(bytes32 root, uint32 leaf) public view returns (bool) {
        if (leaf >= LEAVES) return false;
        return (_used[root][leaf >> 8] >> (leaf & 0xff)) & 1 == 1;
    }

    /// @param word 0..3 (bit i of word w is leaf 256*w + i)
    function usedBitmap(bytes32 root, uint256 word) external view returns (uint256) {
        if (word >= 4) return 0;
        return _used[root][word];
    }

    /// Number of consumed leaves of `root` (popcount of the bitmap).
    function usedCount(bytes32 root) external view returns (uint256 count) {
        for (uint256 w; w < 4; ++w) {
            uint256 x = _used[root][w];
            while (x != 0) {
                x &= x - 1;
                ++count;
            }
        }
    }

    /// @return state 0 NONE, 1 LOCKED, 2 OPEN, 3 EXPIRED; @return e the stored exit (zero when NONE).
    function exitState(address account) public view returns (uint8 state, Exit memory e) {
        e = pendingExit[account];
        if (e.unlockAt == 0) return (EXIT_NONE, e);
        if (block.timestamp < e.unlockAt) return (EXIT_LOCKED, e);
        if (block.timestamp < e.expiresAt) return (EXIT_OPEN, e);
        return (EXIT_EXPIRED, e);
    }

    // ------------------------------------------------------------------ digests (Q6 / 4.4 encoding)

    function _withdrawDigest(address account, bytes32 root, address token, address to, uint256 amount, uint32 leaf)
        internal
        view
        returns (bytes32)
    {
        return keccak256(
            abi.encode(_withdrawTag, block.chainid, address(this), account, root, token, to, amount, uint256(leaf))
        );
    }

    function _rotateDigest(address account, bytes32 oldRoot, bytes32 newRoot) internal view returns (bytes32) {
        return keccak256(abi.encode(_rotateTag, block.chainid, address(this), account, oldRoot, newRoot));
    }

    function _cancelDigest(address account, bytes32 root, uint64 nonce) internal view returns (bytes32) {
        return keccak256(abi.encode(_cancelTag, block.chainid, address(this), account, root, uint256(nonce)));
    }

    // ------------------------------------------------------------------ internal state transitions

    /// setRoot checks (in order): r != 0; !closed; rootOf == 0; root never registered and not retired.
    function _setRoot(address account, bytes32 r) internal {
        if (r == bytes32(0)) revert ZeroRoot();
        if (closed[account]) revert AccountClosed();
        if (rootOf[account] != bytes32(0)) revert RootAlreadySet();
        _requireFreshRoot(r);
        rootOf[account] = r;
        rootOwner[r] = account;
        emit RootSet(account, r);
    }

    /// rotateRoot: both trees sign rotateDigest(old, new); the old root is retired; a pending exit is cancelled.
    function _rotateRoot(
        address account,
        bytes32 newRoot,
        uint32 oldLeaf,
        bytes calldata oldSig,
        uint32 newLeaf,
        bytes calldata newSig
    ) internal {
        bytes32 oldRoot = _requireRoot(account);
        if (newRoot == bytes32(0)) revert ZeroRoot();
        _requireFreshRoot(newRoot);
        bytes32 d = _rotateDigest(account, oldRoot, newRoot);
        _consume(oldRoot, oldLeaf, d, oldSig, ACTION_ROTATE_OLD);
        _consume(newRoot, newLeaf, d, newSig, ACTION_ROTATE_NEW);

        rootRetired[oldRoot] = true;
        rootOf[account] = newRoot;
        rootOwner[newRoot] = account;
        Exit storage p = pendingExit[account];
        if (p.unlockAt != 0) {
            uint64 nonce = p.nonce;
            delete pendingExit[account];
            emit ExitCancelled(account, nonce, oldLeaf, true);
        }
        emit RootRotated(account, oldRoot, newRoot);
        emit RootRetired(account, oldRoot);
    }

    /// requestExit checks: to != 0; rootOf != 0; !closed. Replaces any previous request (new nonce, clock restarts).
    function _requestExit(address account, address to) internal returns (uint64 nonce) {
        if (to == address(0)) revert ZeroAddress();
        _requireRoot(account);
        if (closed[account]) revert AccountClosed();
        nonce = ++exitNonce[account];
        uint64 unlockAt = uint64(block.timestamp) + EXIT_DELAY;
        uint64 expiresAt = unlockAt + EXIT_WINDOW;
        pendingExit[account] = Exit({to: to, nonce: nonce, unlockAt: unlockAt, expiresAt: expiresAt});
        emit ExitRequested(account, nonce, to, unlockAt, expiresAt);
    }

    /// cancelExit: callable by anyone holding a one-time signature over cancelDigest(account, root, nonce).
    /// The leaf is burned even if the nonce is stale.
    function _cancelExit(address account, uint64 nonce, uint32 leaf, bytes calldata sig)
        internal
        returns (bool wasPending)
    {
        bytes32 root = _requireRoot(account);
        _consume(root, leaf, _cancelDigest(account, root, nonce), sig, ACTION_CANCEL);
        Exit storage p = pendingExit[account];
        wasPending = p.unlockAt != 0 && p.nonce == nonce;
        if (wasPending) delete pendingExit[account];
        emit ExitCancelled(account, nonce, leaf, wasPending);
    }

    /// executeExit checks: pending; now >= unlockAt; now < expiresAt; then the `_beforeExitExecute` hook.
    /// Effects: delete pending; closed = true; retire the root; rootOf = 0; `_payOutExit`; ExitExecuted.
    function _executeExit(address account) internal returns (Exit memory e) {
        e = pendingExit[account];
        if (e.unlockAt == 0) revert NoPendingExit();
        if (block.timestamp < e.unlockAt) revert ExitLocked(e.unlockAt);
        if (block.timestamp >= e.expiresAt) revert ExitExpired(e.expiresAt);
        _beforeExitExecute(account, e);

        delete pendingExit[account];
        closed[account] = true;
        bytes32 root = rootOf[account];
        rootRetired[root] = true;
        emit RootRetired(account, root);
        rootOf[account] = bytes32(0);

        _payOutExit(account, e.to);
        emit ExitExecuted(account, e.nonce, e.to);
    }

    /// Consume one leaf: range; not used; mark used; verify (a failed verify reverts and so un-marks); KeyUsed.
    function _consume(bytes32 root, uint32 leaf, bytes32 d, bytes calldata sig, uint8 action) internal {
        if (leaf >= LEAVES) revert LeafOutOfRange(leaf);
        uint256 w = leaf >> 8;
        uint256 bit = uint256(1) << (leaf & 0xff);
        uint256 word = _used[root][w];
        if (word & bit != 0) revert KeyAlreadyUsed(root, leaf);
        _used[root][w] = word | bit;
        if (!verifier.verify(d, root, leaf, sig)) revert BadSignature();
        emit KeyUsed(root, leaf, action);
    }

    function _requireRoot(address account) internal view returns (bytes32 root) {
        root = rootOf[account];
        if (root == bytes32(0)) revert NoRoot();
    }

    function _requireFreshRoot(bytes32 r) internal view {
        if (rootOwner[r] != address(0) || rootRetired[r]) revert RootUnavailable(r);
    }

    // ------------------------------------------------------------------ hooks

    /// Extra precondition for executing an exit (runs after the time checks, before any state change).
    function _beforeExitExecute(
        address,
        /* account */
        Exit memory /* e */
    )
        internal
        virtual {}

    /// Move the closed account's assets to `to`. Must not revert on a single failing asset if the exit is to
    /// stay unblockable (SableVault keeps a failing token's balance for `claimClosed`).
    function _payOutExit(address account, address to) internal virtual;
}
