// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {VaultTestBase} from "./utils/VaultTestBase.sol";
import {TestToken} from "./utils/TestTokens.sol";
import {console2} from "forge-std/Test.sol";

/// Local execution gas for the PQ core, written to docs/measurements/pq-core.json when
/// PQ_WRITE_MEASUREMENTS=true (GIT_COMMIT names the measured commit). Each number is the gasleft() delta around
/// one external call from the test contract: it includes the CALL and calldata-copy cost inside the EVM but NOT
/// the 21,000 intrinsic gas, the calldata bytes gas, or Arbitrum's L1 data component (V12, deferred to the fork
/// run). Vault operations are measured from the same fresh state each time (state snapshot / revert), so storage
/// writes are first-time writes (e.g. the first leaf of a bitmap word).
contract GasPqCoreTest is VaultTestBase {
    string constant OUT = "../../docs/measurements/pq-core.json";
    string constant J = "pq-core";

    /// Kept in memory: vm.revertToState also reverts this contract's storage.
    struct M {
        uint256 best;
        uint256 worst;
        uint256 avg;
        uint256 minR;
        uint256 maxR;
        uint256 gWithdrawErc20;
        uint256 gWithdrawNative;
        uint256 gRotate;
        uint256 gRequest;
        uint256 gCancel;
        uint256 gExit2;
        uint256 gSetRoot;
        uint256 gDeposit;
    }

    function setUp() public override {
        super.setUp();
        _requireFfi();
    }

    function _verifyGas(bytes32 d, bytes32 r, uint32 l, bytes memory sig) internal view returns (uint256 g) {
        g = gasleft();
        bool ok = verifier.verify(d, r, l, sig);
        g -= gasleft();
        require(ok, "gas: signature did not verify");
    }

    function test_gas_measurements() public {
        M memory m;
        // ---- verify: best / worst digit patterns (proof vectors #2 all-f, #1 all-0) and an average over keccak
        // digests (32 TS-signed random digests).
        string memory pv = vm.readFile("../../kat/proof-vectors.json");
        m.worst = _verifyGas(
            vm.parseJsonBytes32(pv, ".vectors[0].digest"),
            vm.parseJsonBytes32(pv, ".vectors[0].root"),
            uint32(vm.parseJsonUint(pv, ".vectors[0].leaf")),
            vm.parseJsonBytes(pv, ".vectors[0].sig")
        );
        m.best = _verifyGas(
            vm.parseJsonBytes32(pv, ".vectors[1].digest"),
            vm.parseJsonBytes32(pv, ".vectors[1].root"),
            uint32(vm.parseJsonUint(pv, ".vectors[1].leaf")),
            vm.parseJsonBytes(pv, ".vectors[1].sig")
        );
        uint256 sum;
        m.minR = type(uint256).max;

        uint256 n = 32;
        for (uint32 i; i < n; ++i) {
            bytes32 d = keccak256(abi.encode("gas sample", i));
            (bytes32 r, bytes memory s) = _wots(MASTER_C, address(0xC0FFEE), 0, i, d);
            uint256 g = _verifyGas(d, r, i, s);
            sum += g;
            if (g < m.minR) m.minR = g;
            if (g > m.maxR) m.maxR = g;
        }
        m.avg = sum / n;
        assertLt(m.best, m.avg);
        assertLt(m.avg, m.worst);

        // ---- vault operations
        bytes32 rootA = _aliceRoot();
        bytes32 rootA1 = _root(MASTER_A, 1);
        _deposit(alice, tok, 1_000_000);
        _depositNative(alice, 1 ether);
        uint256 snap = vm.snapshotState();

        bytes memory sig = _withdrawSig(MASTER_A, 0, alice, address(tok), bob, 1000, 0);
        vm.prank(alice);
        uint256 g0 = gasleft();
        vault.withdraw(address(tok), bob, 1000, 0, sig);
        m.gWithdrawErc20 = g0 - gasleft();
        vm.revertToState(snap);

        sig = _withdrawSig(MASTER_A, 0, alice, address(0), bob, 0.5 ether, 0);
        vm.prank(alice);
        g0 = gasleft();
        vault.withdraw(address(0), bob, 0.5 ether, 0, sig);
        m.gWithdrawNative = g0 - gasleft();
        vm.revertToState(snap);

        bytes32 rd = vault.rotateDigest(alice, rootA, rootA1);
        bytes memory oldSig = _sign(MASTER_A, 0, 1, rd);
        bytes memory newSig = _sign(MASTER_A, 1, 0, rd);
        vm.prank(alice);
        g0 = gasleft();
        vault.rotateRoot(rootA1, 1, oldSig, 0, newSig);
        m.gRotate = g0 - gasleft();
        vm.revertToState(snap);

        vm.prank(alice);
        g0 = gasleft();
        vault.requestExit(carol);
        m.gRequest = g0 - gasleft();
        sig = _cancelSig(MASTER_A, 0, alice, 1, 2);
        vm.prank(relayer);
        g0 = gasleft();
        vault.cancelExit(alice, 1, 2, sig);
        m.gCancel = g0 - gasleft();
        vm.revertToState(snap);

        vm.prank(alice);
        vault.requestExit(carol);
        vm.warp(block.timestamp + 14 days);
        vm.prank(alice);
        g0 = gasleft();
        vault.executeExit();
        m.gExit2 = g0 - gasleft();
        vm.revertToState(snap);

        vm.prank(bob);
        g0 = gasleft();
        vault.setRoot(keccak256("gas-root"));
        m.gSetRoot = g0 - gasleft();
        tok.mint(bob, 10);
        vm.prank(bob);
        tok.approve(address(vault), 10);
        vm.prank(bob);
        g0 = gasleft();
        vault.deposit(address(tok), 10);
        m.gDeposit = g0 - gasleft();

        _report(m);
    }

    function _report(M memory m) internal {
        console2.log("verify best (all-f)", m.best);
        console2.log("verify worst (all-0)", m.worst);
        console2.log("verify avg, min, max of 32 random digests", m.avg, m.minR, m.maxR);
        console2.log("withdraw erc20 / native", m.gWithdrawErc20, m.gWithdrawNative);
        console2.log("rotateRoot", m.gRotate);
        console2.log("requestExit / cancelExit", m.gRequest, m.gCancel);
        console2.log("executeExit (2 tokens)", m.gExit2);
        console2.log("setRoot / first deposit", m.gSetRoot, m.gDeposit);

        if (!vm.envOr("PQ_WRITE_MEASUREMENTS", false)) return;
        vm.serializeString(J, "label", "local execution gas (forge test, gasleft delta around one external call)");
        vm.serializeString(
            J,
            "excludes",
            "21,000 intrinsic gas, calldata bytes gas, and the Arbitrum L1 data component (V12; deferred to the fork run)"
        );
        vm.serializeString(J, "commit", vm.envOr("GIT_COMMIT", string("unknown")));
        vm.serializeString(J, "compiler", "solc 0.8.26, optimizer 10000 runs, via_ir false, evm cancun");
        vm.serializeString(
            J,
            "command",
            "PQ_WRITE_MEASUREMENTS=true GIT_COMMIT=<sha> FOUNDRY_PROFILE=ffi forge test --offline --match-test test_gas_measurements"
        );
        vm.serializeUint(J, "verify_best_allF", m.best);
        vm.serializeUint(J, "verify_worst_all0", m.worst);
        vm.serializeUint(J, "verify_avg_32_random_digests", m.avg);
        vm.serializeUint(J, "verify_min_32_random_digests", m.minR);
        vm.serializeUint(J, "verify_max_32_random_digests", m.maxR);
        vm.serializeUint(J, "withdraw_erc20", m.gWithdrawErc20);
        vm.serializeUint(J, "withdraw_native", m.gWithdrawNative);
        vm.serializeUint(J, "rotateRoot", m.gRotate);
        vm.serializeUint(J, "requestExit", m.gRequest);
        vm.serializeUint(J, "cancelExit", m.gCancel);
        vm.serializeUint(J, "executeExit_2_tokens", m.gExit2);
        vm.serializeUint(J, "setRoot", m.gSetRoot);
        string memory out = vm.serializeUint(J, "deposit_erc20_first", m.gDeposit);
        vm.writeJson(out, OUT);
    }
}
