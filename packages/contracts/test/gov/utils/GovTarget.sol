// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// TEST ONLY. A governed contract with a few setters.
contract GovTarget {
    address public immutable governor;
    uint256 public value;
    bool public paused = true;
    bytes public reentryCall;

    error OnlyGovernor();
    error Boom();

    constructor(address governor_) {
        governor = governor_;
    }

    function setValue(uint256 v) external returns (uint256) {
        if (msg.sender != governor) revert OnlyGovernor();
        value = v;
        return v * 2;
    }

    function unpause() external {
        if (msg.sender != governor) revert OnlyGovernor();
        paused = false;
    }

    function fail() external pure {
        revert Boom();
    }

    function setReentry(bytes calldata data) external {
        reentryCall = data;
    }

    function reenter() external {
        (bool ok, bytes memory ret) = governor.call(reentryCall);
        if (!ok) {
            assembly {
                revert(add(ret, 32), mload(ret))
            }
        }
    }

    function notAllowed() external {}
}
