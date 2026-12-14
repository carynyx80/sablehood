// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {PqGuard} from "../../../src/core/PqGuard.sol";
import {IWotsVerifier} from "../../../src/interfaces/IWotsVerifier.sol";

/// Test-only PqGuard inheritor with the margin tags of section 4.4, standing in for SablePerps' quantum mode.
/// Shows the parameterisation (digests match the margin KATs) and the `_beforeExitExecute` hook.
contract TestMarginGuard is PqGuard {
    bytes32 public constant MARGIN_WITHDRAW_TAG = keccak256("sablehold/v1/margin-withdraw");
    bytes32 public constant MARGIN_ROTATE_TAG = keccak256("sablehold/v1/margin-rotate");
    bytes32 public constant MARGIN_CANCEL_TAG = keccak256("sablehold/v1/margin-cancel");

    mapping(address => uint256) public openPositions;
    mapping(address => uint256) public paidOut;

    error OpenPositions(uint256 count);

    constructor(IWotsVerifier v) PqGuard(v, MARGIN_WITHDRAW_TAG, MARGIN_ROTATE_TAG, MARGIN_CANCEL_TAG) {}

    function setRoot(bytes32 r) external {
        _setRoot(msg.sender, r);
    }

    function requestExit(address to) external {
        _requestExit(msg.sender, to);
    }

    function executeExit() external {
        _executeExit(msg.sender);
    }

    function setOpenPositions(uint256 n) external {
        openPositions[msg.sender] = n;
    }

    function marginWithdrawDigest(address account, address token, address to, uint256 amount, uint32 leaf)
        external
        view
        returns (bytes32)
    {
        return _withdrawDigest(account, rootOf[account], token, to, amount, leaf);
    }

    function marginRotateDigest(address account, bytes32 oldRoot, bytes32 newRoot) external view returns (bytes32) {
        return _rotateDigest(account, oldRoot, newRoot);
    }

    function marginCancelDigest(address account, uint64 nonce) external view returns (bytes32) {
        return _cancelDigest(account, rootOf[account], nonce);
    }

    function _beforeExitExecute(address account, Exit memory) internal view override {
        uint256 n = openPositions[account];
        if (n != 0) revert OpenPositions(n);
    }

    function _payOutExit(address account, address) internal override {
        paidOut[account] += 1;
    }
}
