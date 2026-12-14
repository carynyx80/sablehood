// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";

/// Real WOTS+ signatures for tests, produced by the TypeScript signer through `vm.ffi`:
///   node ../wots/bin/sign.mjs <master> <chainId> <contract> <epoch> <leaf> <digest>  ->  abi.encode(root, sig)
/// Needs `pnpm -C packages/wots build` (packages/wots) and ffi enabled (`FOUNDRY_PROFILE=ffi`). Suites that need it call
/// `_requireFfi()` in setUp, which skips them cleanly when ffi is off (the default profile).
/// The masters are public test constants and guard nothing.
abstract contract PqTestBase is Test {
    bytes32 internal constant MASTER_A = keccak256("sablehold test master A");
    bytes32 internal constant MASTER_B = keccak256("sablehold test master B");
    bytes32 internal constant MASTER_C = keccak256("sablehold test master C");
    string internal constant SIGNER = "../wots/bin/sign.mjs";

    function _ffiAvailable() internal returns (bool) {
        string[] memory c = new string[](2);
        c[0] = "node";
        c[1] = "--version";
        try vm.ffi(c) returns (bytes memory) {
            return true;
        } catch {
            return false;
        }
    }

    function _requireFfi() internal {
        if (!_ffiAvailable()) {
            vm.skip(true);
        }
    }

    /// Signs `digest` at `leaf` with the tree of (master, block.chainid, ctxAddr, epoch).
    function _wots(bytes32 master, address ctxAddr, uint32 epoch, uint32 leaf, bytes32 digest)
        internal
        returns (bytes32 root, bytes memory sig)
    {
        string[] memory cmd = new string[](8);
        cmd[0] = "node";
        cmd[1] = SIGNER;
        cmd[2] = vm.toString(master);
        cmd[3] = vm.toString(block.chainid);
        cmd[4] = vm.toString(ctxAddr);
        cmd[5] = vm.toString(uint256(epoch));
        cmd[6] = vm.toString(uint256(leaf));
        cmd[7] = vm.toString(digest);
        (root, sig) = abi.decode(vm.ffi(cmd), (bytes32, bytes));
    }

    /// The account root of (master, chainId, ctxAddr, epoch), read from the signer's output for a fixed probe
    /// digest (the signature itself is discarded; these test seeds guard nothing).
    function _treeRoot(bytes32 master, address ctxAddr, uint32 epoch) internal returns (bytes32 root) {
        (root,) = _wots(master, ctxAddr, epoch, 1023, keccak256("sablehold test root probe"));
    }
}
