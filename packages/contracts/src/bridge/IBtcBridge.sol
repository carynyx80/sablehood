// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @notice Read interface of BtcHeaderRelay used by the bridge, the reserve ledger and off-chain services.
interface IBtcHeaderRelay {
    function SIGNET_MODE() external view returns (bool);
    function confirmations(bytes32 blockHash) external view returns (uint256);
    function merkleRootOf(bytes32 blockHash) external view returns (bytes32);
    function heightOf(bytes32 blockHash) external view returns (uint256);
    function isKnown(bytes32 blockHash) external view returns (bool);
    function bestHeight() external view returns (uint256);
    function bestTip() external view returns (bytes32);
}

/// @notice Deposit script registry read interface.
interface IDepositRegistry {
    function accountOf(bytes32 scriptHash) external view returns (address);
}

/// @notice Mint/burn surface of SableSats, callable only by its immutable bridge.
interface ISableSats {
    function BRIDGE() external view returns (address);
    function mint(address to, uint256 amount) external;
    function burn(address from, uint256 amount) external;
    function totalSupply() external view returns (uint256);
}

/// @notice What ReserveLedger reads from the bridge.
interface IBridgeLiabilities {
    function minConf() external view returns (uint256);
    function unpaidWithdrawalSats() external view returns (uint256);
}

/// @notice What the bridge reads from ReserveLedger.
interface IReserveLedger {
    function BRIDGE() external view returns (address);
    function reserveHealthy() external view returns (bool);
    function isReserveScript(bytes32 scriptKeccak) external view returns (bool);
}
