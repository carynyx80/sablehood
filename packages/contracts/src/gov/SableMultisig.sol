// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";

/// @title SableMultisig
/// @notice Small M-of-N owner multisig, used as the SableGovernor multisig if a Safe deployment is not available
///         on the target chain (V11). Executes one plain CALL per nonce, authorised by `threshold` EIP-712 ECDSA
///         signatures from distinct owners, supplied sorted by signer address (strictly ascending).
/// @dev No delegatecall, no modules, no fallback handler, no signature types other than 65-byte r‖s‖v ECDSA.
///      High-s and v ∉ {27, 28} are rejected (OpenZeppelin ECDSA). Owners can be changed only by the multisig
///      itself (a self-call through `execute`).
contract SableMultisig is EIP712, ReentrancyGuard {
    bytes32 public constant EXECUTE_TYPEHASH =
        keccak256("Execute(address target,uint256 value,bytes data,uint256 nonce,uint256 deadline)");

    address[] internal _owners;
    mapping(address => bool) public isOwner;
    uint256 public threshold;
    uint256 public nonce;

    event OwnersChanged(address[] owners, uint256 threshold);
    event ExecutionSuccess(uint256 indexed nonce, address indexed target, uint256 value, bytes32 dataHash, bytes ret);
    event Received(address indexed from, uint256 amount);

    error InvalidOwner(address owner);
    error OwnersNotSorted();
    error InvalidThreshold(uint256 threshold, uint256 owners);
    error Expired(uint256 deadline);
    error BadSignaturesLength(uint256 length, uint256 expected);
    error InvalidSignature(uint256 index);
    error NotOwner(address signer);
    error SignersNotAscending(uint256 index);
    error NotSelf();
    error CallFailed(bytes ret);

    constructor(address[] memory owners_, uint256 threshold_) EIP712("SableMultisig", "1") {
        _setOwners(owners_, threshold_);
    }

    receive() external payable {
        emit Received(msg.sender, msg.value);
    }

    /// @notice Execute `target.call{value}(data)` with `threshold` owner signatures over `executeDigest`.
    /// @param signatures concatenation of `threshold` 65-byte signatures (r ‖ s ‖ v), signers strictly ascending.
    function execute(address target, uint256 value, bytes calldata data, uint256 deadline, bytes calldata signatures)
        external
        nonReentrant
        returns (bytes memory ret)
    {
        if (block.timestamp > deadline) revert Expired(deadline);
        uint256 n = nonce;
        bytes32 digest = executeDigest(target, value, data, n, deadline);
        _checkSignatures(digest, signatures);
        nonce = n + 1;
        bool ok;
        (ok, ret) = target.call{value: value}(data);
        if (!ok) revert CallFailed(ret);
        emit ExecutionSuccess(n, target, value, keccak256(data), ret);
    }

    /// @notice Replace the owner set. Only callable by the multisig itself via `execute`.
    function changeOwners(address[] calldata owners_, uint256 threshold_) external {
        if (msg.sender != address(this)) revert NotSelf();
        address[] memory old = _owners;
        for (uint256 i = 0; i < old.length; ++i) {
            isOwner[old[i]] = false;
        }
        _setOwners(owners_, threshold_);
    }

    // ------------------------------------------------------------------ views
    function executeDigest(address target, uint256 value, bytes calldata data, uint256 nonce_, uint256 deadline)
        public
        view
        returns (bytes32)
    {
        return _hashTypedDataV4(
            keccak256(abi.encode(EXECUTE_TYPEHASH, target, value, keccak256(data), nonce_, deadline))
        );
    }

    function domainSeparator() external view returns (bytes32) {
        return _domainSeparatorV4();
    }

    function getOwners() external view returns (address[] memory) {
        return _owners;
    }

    // ------------------------------------------------------------------ internals
    function _checkSignatures(bytes32 digest, bytes calldata sigs) private view {
        uint256 t = threshold;
        if (sigs.length != t * 65) revert BadSignaturesLength(sigs.length, t * 65);
        address last = address(0);
        for (uint256 i = 0; i < t; ++i) {
            bytes calldata s = sigs[i * 65:(i + 1) * 65];
            bytes32 r = bytes32(s[0:32]);
            bytes32 sv = bytes32(s[32:64]);
            uint8 v = uint8(s[64]);
            (address signer, ECDSA.RecoverError err,) = ECDSA.tryRecover(digest, v, r, sv);
            if (err != ECDSA.RecoverError.NoError || signer == address(0)) revert InvalidSignature(i);
            if (!isOwner[signer]) revert NotOwner(signer);
            if (signer <= last) revert SignersNotAscending(i);
            last = signer;
        }
    }

    function _setOwners(address[] memory owners_, uint256 threshold_) private {
        uint256 n = owners_.length;
        if (threshold_ == 0 || threshold_ > n) revert InvalidThreshold(threshold_, n);
        address last = address(0);
        for (uint256 i = 0; i < n; ++i) {
            address o = owners_[i];
            if (o == address(0) || o == address(this)) revert InvalidOwner(o);
            if (o <= last) revert OwnersNotSorted();
            last = o;
            isOwner[o] = true;
        }
        _owners = owners_;
        threshold = threshold_;
        emit OwnersChanged(owners_, threshold_);
    }
}
