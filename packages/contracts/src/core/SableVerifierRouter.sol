// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IKeyedVerifier} from "../interfaces/IKeyedVerifier.sol";

/// @title SableVerifierRouter
/// @notice Discovery router from scheme id to an IKeyedVerifier (1 = ECDSA, 2 = WOTS+). Admin-changeable, so
///         nothing that holds value reads from it: SableVault uses its own immutable verifier.
contract SableVerifierRouter {
    uint8 public constant SCHEME_ECDSA = 1;
    uint8 public constant SCHEME_WOTS = 2;

    address public admin;
    address public pendingAdmin;
    mapping(uint8 => address) public verifiers;

    event VerifierSet(uint8 indexed scheme, address impl);
    event AdminTransferStarted(address indexed to);
    event AdminTransferred(address indexed from, address indexed to);

    error NotAdmin();
    error NotPendingAdmin();
    error ZeroAddress();
    error LengthMismatch();

    /// @param admin_ initial admin; @param schemes / impls initial verifiers (same length).
    constructor(address admin_, uint8[] memory schemes, address[] memory impls) {
        if (admin_ == address(0)) revert ZeroAddress();
        if (schemes.length != impls.length) revert LengthMismatch();
        admin = admin_;
        emit AdminTransferred(address(0), admin_);
        for (uint256 i; i < schemes.length; ++i) {
            verifiers[schemes[i]] = impls[i];
            emit VerifierSet(schemes[i], impls[i]);
        }
    }

    modifier onlyAdmin() {
        if (msg.sender != admin) revert NotAdmin();
        _;
    }

    /// impl may be 0 to remove a scheme.
    function setVerifier(uint8 scheme, address impl) external onlyAdmin {
        verifiers[scheme] = impl;
        emit VerifierSet(scheme, impl);
    }

    /// Two-step: `to` must call acceptAdmin. `to == 0` cancels a pending transfer.
    function transferAdmin(address to) external onlyAdmin {
        pendingAdmin = to;
        emit AdminTransferStarted(to);
    }

    function acceptAdmin() external {
        if (msg.sender != pendingAdmin || msg.sender == address(0)) revert NotPendingAdmin();
        address from = admin;
        admin = msg.sender;
        pendingAdmin = address(0);
        emit AdminTransferred(from, msg.sender);
    }

    /// False if the scheme is unset, the verifier reverts, or it returns anything but a true word.
    function verify(uint8 scheme, bytes32 digest, bytes calldata key, bytes calldata sig)
        external
        view
        returns (bool ok)
    {
        address impl = verifiers[scheme];
        if (impl == address(0)) return false;
        bytes memory data = abi.encodeCall(IKeyedVerifier.verify, (digest, key, sig));
        assembly ("memory-safe") {
            mstore(0, 0)
            let success := staticcall(gas(), impl, add(data, 32), mload(data), 0, 32)
            ok := and(success, and(gt(returndatasize(), 31), eq(mload(0), 1)))
        }
    }
}
