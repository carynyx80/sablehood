// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IWotsVerifier} from "../interfaces/IWotsVerifier.sol";
import {PqGuard} from "./PqGuard.sol";

/// @title SableVault
/// @notice Post-quantum vault (Appendix Q7.2). Withdrawals need the wallet (msg.sender) and a one-time WOTS+
///         signature. Without the hash key, the only way out is a 14-day, publicly visible, cancellable exit that
///         closes the account for good and retires its root. Deposits are self-only. No pause, no fee, no caps;
///         the owner can only sweep tokens that are not owed to any account.
contract SableVault is PqGuard, ReentrancyGuard {
    using SafeERC20 for IERC20;

    address public constant NATIVE = address(0);
    uint256 public constant MAX_TOKENS_PER_ACCOUNT = 32;
    bytes32 public constant WITHDRAW_TAG = keccak256("sablehold/v1/withdraw");
    bytes32 public constant ROTATE_TAG = keccak256("sablehold/v1/rotate");
    bytes32 public constant CANCEL_TAG = keccak256("sablehold/v1/cancel");

    /// May only call sweepSurplus.
    address public immutable owner;

    /// account => token => amount
    mapping(address => mapping(address => uint256)) public balanceOf;
    /// tokens with a non-zero balance (at most MAX_TOKENS_PER_ACCOUNT)
    mapping(address => address[]) internal _tokensOf;
    /// account => token => index + 1 in _tokensOf
    mapping(address => mapping(address => uint256)) internal _tokenSlot;
    /// token => sum of all balances
    mapping(address => uint256) public totalHeld;

    event Deposited(address indexed account, address indexed token, uint256 amount);
    event Withdrawn(address indexed account, address indexed token, address to, uint256 amount, uint32 leaf);
    event ExitTransfer(address indexed account, address indexed token, address to, uint256 amount, bool ok);
    event ClosedClaim(address indexed account, address indexed token, address to, uint256 amount);
    event SurplusSwept(address indexed token, address to, uint256 amount);

    error AccountNotClosed();
    error ZeroAmount();
    error InsufficientBalance(uint256 have, uint256 want);
    error NothingReceived();
    error TooManyTokens();
    error NativeTransferFailed();
    error NotOwner();
    error NoSurplus();

    constructor(IWotsVerifier verifier_, address owner_) PqGuard(verifier_, WITHDRAW_TAG, ROTATE_TAG, CANCEL_TAG) {
        if (owner_ == address(0)) revert ZeroAddress();
        owner = owner_;
    }

    // ------------------------------------------------------------------ roots

    function setRoot(bytes32 r) external nonReentrant {
        _setRoot(msg.sender, r);
    }

    function rotateRoot(bytes32 newRoot, uint32 oldLeaf, bytes calldata oldSig, uint32 newLeaf, bytes calldata newSig)
        external
        nonReentrant
    {
        _rotateRoot(msg.sender, newRoot, oldLeaf, oldSig, newLeaf, newSig);
    }

    // ------------------------------------------------------------------ deposits (self only)

    function deposit(address token, uint256 amount) external nonReentrant {
        if (token == NATIVE) revert ZeroAddress();
        if (amount == 0) revert ZeroAmount();
        _requireRoot(msg.sender);
        if (closed[msg.sender]) revert AccountClosed();
        uint256 before = IERC20(token).balanceOf(address(this));
        IERC20(token).safeTransferFrom(msg.sender, address(this), amount);
        uint256 credited = IERC20(token).balanceOf(address(this)) - before;
        if (credited == 0) revert NothingReceived();
        _credit(msg.sender, token, credited);
    }

    function depositNative() external payable nonReentrant {
        _depositNative();
    }

    receive() external payable nonReentrant {
        _depositNative();
    }

    function _depositNative() private {
        if (msg.value == 0) revert ZeroAmount();
        _requireRoot(msg.sender);
        if (closed[msg.sender]) revert AccountClosed();
        _credit(msg.sender, NATIVE, msg.value);
    }

    // ------------------------------------------------------------------ fast withdraw (wallet + WOTS+)

    function withdraw(address token, address to, uint256 amount, uint32 leaf, bytes calldata sig)
        external
        nonReentrant
    {
        if (to == address(0)) revert ZeroAddress();
        if (amount == 0) revert ZeroAmount();
        bytes32 root = _requireRoot(msg.sender);
        uint256 have = balanceOf[msg.sender][token];
        if (have < amount) revert InsufficientBalance(have, amount);
        _consume(root, leaf, _withdrawDigest(msg.sender, root, token, to, amount, leaf), sig, ACTION_WITHDRAW);
        _debit(msg.sender, token, have, amount);
        _send(token, to, amount);
        emit Withdrawn(msg.sender, token, to, amount, leaf);
    }

    // ------------------------------------------------------------------ slow exit (wallet only)

    function requestExit(address to) external nonReentrant {
        _requestExit(msg.sender, to);
    }

    /// Anyone may submit: the one-time signature is the authorisation.
    function cancelExit(address account, uint64 nonce, uint32 leaf, bytes calldata sig) external nonReentrant {
        _cancelExit(account, nonce, leaf, sig);
    }

    function executeExit() external nonReentrant {
        _executeExit(msg.sender);
    }

    /// Best-effort transfer of every token to `to`; a failing token keeps its balance (claimable via claimClosed).
    function _payOutExit(address account, address to) internal override {
        address[] memory toks = _tokensOf[account];
        for (uint256 i; i < toks.length; ++i) {
            address token = toks[i];
            uint256 amount = balanceOf[account][token];
            bool ok = token == NATIVE ? _tryNative(to, amount) : _tryErc20(token, to, amount);
            if (ok) _debit(account, token, amount, amount);
            emit ExitTransfer(account, token, to, amount, ok);
        }
    }

    function claimClosed(address token, address to) external nonReentrant {
        if (!closed[msg.sender]) revert AccountNotClosed();
        uint256 amount = balanceOf[msg.sender][token];
        if (amount == 0) revert ZeroAmount();
        _debit(msg.sender, token, amount, amount);
        _send(token, to, amount);
        emit ClosedClaim(msg.sender, token, to, amount);
    }

    // ------------------------------------------------------------------ owner

    function sweepSurplus(address token, address to) external nonReentrant {
        if (msg.sender != owner) revert NotOwner();
        uint256 actual = token == NATIVE ? address(this).balance : IERC20(token).balanceOf(address(this));
        uint256 held = totalHeld[token];
        if (actual <= held) revert NoSurplus();
        uint256 surplus = actual - held;
        _send(token, to, surplus);
        emit SurplusSwept(token, to, surplus);
    }

    // ------------------------------------------------------------------ views

    function tokensOf(address account) external view returns (address[] memory) {
        return _tokensOf[account];
    }

    /// Q6 withdraw digest over the account's current root.
    function withdrawDigest(address account, address token, address to, uint256 amount, uint32 leaf)
        external
        view
        returns (bytes32)
    {
        return _withdrawDigest(account, rootOf[account], token, to, amount, leaf);
    }

    function rotateDigest(address account, bytes32 oldRoot, bytes32 newRoot) external view returns (bytes32) {
        return _rotateDigest(account, oldRoot, newRoot);
    }

    /// Q6 cancel digest over the account's current root.
    function cancelDigest(address account, uint64 nonce) external view returns (bytes32) {
        return _cancelDigest(account, rootOf[account], nonce);
    }

    // ------------------------------------------------------------------ accounting

    function _credit(address account, address token, uint256 amount) private {
        if (_tokenSlot[account][token] == 0) {
            address[] storage set = _tokensOf[account];
            if (set.length >= MAX_TOKENS_PER_ACCOUNT) revert TooManyTokens();
            set.push(token);
            _tokenSlot[account][token] = set.length;
        }
        balanceOf[account][token] += amount;
        totalHeld[token] += amount;
        emit Deposited(account, token, amount);
    }

    /// `have` is the current balance (already read by the caller); removes the token from the set at zero.
    function _debit(address account, address token, uint256 have, uint256 amount) private {
        uint256 left = have - amount;
        balanceOf[account][token] = left;
        totalHeld[token] -= amount;
        if (left == 0) {
            address[] storage set = _tokensOf[account];
            uint256 slot = _tokenSlot[account][token];
            uint256 last = set.length;
            if (slot != last) {
                address moved = set[last - 1];
                set[slot - 1] = moved;
                _tokenSlot[account][moved] = slot;
            }
            set.pop();
            delete _tokenSlot[account][token];
        }
    }

    /// Reverting transfer (withdraw, claimClosed, sweepSurplus).
    function _send(address token, address to, uint256 amount) private {
        if (token == NATIVE) {
            if (!_tryNative(to, amount)) revert NativeTransferFailed();
        } else {
            IERC20(token).safeTransfer(to, amount);
        }
    }

    /// Native transfer with all remaining gas; return data is not copied.
    function _tryNative(address to, uint256 amount) private returns (bool ok) {
        assembly ("memory-safe") {
            ok := call(gas(), to, amount, 0, 0, 0, 0)
        }
    }

    /// ERC-20 transfer that tolerates tokens returning nothing (USDT-style). Succeeds iff the call succeeded and
    /// either returned a word equal to 1, or returned nothing from an address that has code. Only the first
    /// return word is read (no unbounded return-data copy).
    function _tryErc20(address token, address to, uint256 amount) private returns (bool ok) {
        bytes memory data = abi.encodeCall(IERC20.transfer, (to, amount));
        assembly ("memory-safe") {
            mstore(0, 0)
            let success := call(gas(), token, 0, add(data, 32), mload(data), 0, 32)
            switch returndatasize()
            case 0 { ok := and(success, gt(extcodesize(token), 0)) }
            default { ok := and(success, and(gt(returndatasize(), 31), eq(mload(0), 1))) }
        }
    }
}
