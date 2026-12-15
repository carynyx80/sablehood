// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IDepositRegistry} from "./IBtcBridge.sol";

/// @title DepositRegistry
/// @notice Maps Bitcoin deposit scripts to Robinhood Chain accounts. An account asks for an index;
///         the operator (btc-watcher hot key, which cannot move BTC) posts the P2WSH witness-script hash
///         for `sortedmulti(2, xpubA/0/i, xpubB/0/i, xpubC/0/i)`. Browsers re-derive it from the
///         published xpubs before showing an address. One script <-> one account, forever.
contract DepositRegistry is IDepositRegistry {
    address public immutable GOVERNOR;
    address public operator;
    uint32 public nextIndex;

    /// @dev account => index + 1 (0 = none)
    mapping(address => uint32) internal _indexPlusOne;
    mapping(uint32 => address) public accountOfIndex;
    mapping(uint32 => bytes32) public scriptHashOfIndex;
    mapping(bytes32 => address) internal _accountOfScript;

    event AddressRequested(address indexed account, uint32 indexed index);
    event ScriptRegistered(address indexed account, uint32 indexed index, bytes32 scriptHash);
    event OperatorChanged(address indexed previous, address indexed operator);

    error OnlyGovernor();
    error OnlyOperator();
    error AlreadyRequested(uint32 index);
    error IndexNotRequested(uint32 index);
    error AccountMismatch();
    error IndexAlreadyRegistered(uint32 index);
    error ScriptAlreadyRegistered(bytes32 scriptHash);
    error ZeroAddress();
    error ZeroScriptHash();
    error IndexSpaceExhausted();

    constructor(address governor, address operator_) {
        if (governor == address(0) || operator_ == address(0)) revert ZeroAddress();
        GOVERNOR = governor;
        operator = operator_;
        emit OperatorChanged(address(0), operator_);
    }

    /// @notice Assign the caller the next deposit index (one per account).
    function requestAddress() external returns (uint32 index) {
        uint32 existing = _indexPlusOne[msg.sender];
        if (existing != 0) revert AlreadyRequested(existing - 1);
        index = nextIndex;
        if (index >= 0x7fffffff) revert IndexSpaceExhausted(); // non-hardened BIP-32 indexes only
        nextIndex = index + 1;
        _indexPlusOne[msg.sender] = index + 1;
        accountOfIndex[index] = msg.sender;
        emit AddressRequested(msg.sender, index);
    }

    /// @notice Operator posts sha256(witnessScript) for `index`. Write-once per index and per script.
    function registerScript(address account, uint32 index, bytes32 scriptHash) external {
        if (msg.sender != operator) revert OnlyOperator();
        if (scriptHash == bytes32(0)) revert ZeroScriptHash();
        address owner = accountOfIndex[index];
        if (owner == address(0)) revert IndexNotRequested(index);
        if (owner != account) revert AccountMismatch();
        if (scriptHashOfIndex[index] != bytes32(0)) revert IndexAlreadyRegistered(index);
        if (_accountOfScript[scriptHash] != address(0)) revert ScriptAlreadyRegistered(scriptHash);
        scriptHashOfIndex[index] = scriptHash;
        _accountOfScript[scriptHash] = account;
        emit ScriptRegistered(account, index, scriptHash);
    }

    /// @notice Rotate the operator hot key (governor only). Existing registrations are unaffected.
    function setOperator(address operator_) external {
        if (msg.sender != GOVERNOR) revert OnlyGovernor();
        if (operator_ == address(0)) revert ZeroAddress();
        emit OperatorChanged(operator, operator_);
        operator = operator_;
    }

    function accountOf(bytes32 scriptHash) external view returns (address) {
        return _accountOfScript[scriptHash];
    }

    /// @return requested whether the account has an index; index its index; scriptHash 0 until registered
    function depositInfo(address account) external view returns (bool requested, uint32 index, bytes32 scriptHash) {
        uint32 p = _indexPlusOne[account];
        if (p == 0) return (false, 0, bytes32(0));
        return (true, p - 1, scriptHashOfIndex[p - 1]);
    }
}
