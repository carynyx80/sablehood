// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @title SableKeys
/// @notice Public directory of post-quantum roots. Informational only: no vault or guard reads it.
contract SableKeys {
    mapping(address => bytes32) public latestAnnounced;

    event RootAnnounced(address indexed account, bytes32 root);

    function announce(bytes32 root) external {
        latestAnnounced[msg.sender] = root;
        emit RootAnnounced(msg.sender, root);
    }
}
