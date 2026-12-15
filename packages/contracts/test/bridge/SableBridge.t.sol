// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";
import {BtcLib} from "../../src/bridge/BtcLib.sol";
import {IBtcHeaderRelay, IDepositRegistry, IReserveLedger, ISableSats} from "../../src/bridge/IBtcBridge.sol";
import {SableBridge} from "../../src/bridge/SableBridge.sol";
import {SableSats} from "../../src/bridge/SableSats.sol";
import {BridgeFixture} from "./BridgeFixture.sol";

contract SableBridgeTest is BridgeFixture {
    bytes internal constant P2WPKH_SCRIPT = hex"0014751e76e8199196d454941c45d1b3a323f1433bd6";

    function setUp() public {
        deployStack(defaultParams());
    }

    // ------------------------------------------------------------------ happy path

    function test_deposit_mints() public {
        Inclusion memory inc = depositTx(alice, 250_000, 6);
        attest(HUGE_RESERVE);
        bytes32 txid = BtcLib.hash256(inc.raw);
        vm.expectEmit(true, true, false, true, address(bridge));
        emit SableBridge.Deposited(alice, txid, 0, 250_000, inc.blockHash);
        uint256 id = prove(inc, 0);
        assertEq(id, 1);
        assertEq(sats.balanceOf(alice), 250_000);
        assertEq(sats.totalSupply(), 250_000);
        assertEq(bridge.totalMinted(), 250_000);
        SableBridge.Deposit memory d = bridge.getDeposit(id);
        assertEq(uint8(d.state), uint8(SableBridge.DepositState.Minted));
        assertEq(d.txid, txid);
        assertEq(bridge.depositIdFor(txid, 0), 1);
        assertEq(sats.decimals(), 0);
    }

    function test_anyone_can_prove() public {
        Inclusion memory inc = depositTx(alice, 50_000, 6);
        attest(HUGE_RESERVE);
        vm.prank(bob);
        prove(inc, 0);
        assertEq(sats.balanceOf(alice), 50_000);
        assertEq(sats.balanceOf(bob), 0);
    }

    // ------------------------------------------------------------------ proveDeposit revert paths (spec order)

    function test_revert_insufficient_confirmations() public {
        Inclusion memory inc = depositTx(alice, 50_000, 5);
        vm.expectRevert(abi.encodeWithSelector(SableBridge.InsufficientConfirmations.selector, 5, 6));
        prove(inc, 0);
        mine(1);
        prove(inc, 0);
    }

    function test_revert_unknown_block() public {
        Inclusion memory inc = depositTx(alice, 50_000, 6);
        vm.expectRevert(abi.encodeWithSelector(SableBridge.InsufficientConfirmations.selector, 0, 6));
        bridge.proveDeposit(keccak256("unknown"), inc.raw, inc.proof, inc.txIndex, 0);
    }

    function test_revert_block_not_on_best_chain() public {
        // the block is known but was reorged out: confirmations are 0
        BtcChain memory c = chainS;
        Inclusion memory inc = depositTx(alice, 50_000, 6);
        BtcChain memory fork = BtcChain(c.relay, c.tip, c.height, c.time + 1);
        addEmptyBlocks(fork, 7);
        assertEq(relay().bestTip(), fork.tip);
        assertEq(relay().confirmations(inc.blockHash), 0);
        vm.expectRevert(abi.encodeWithSelector(SableBridge.InsufficientConfirmations.selector, 0, 6));
        prove(inc, 0);
    }

    function test_revert_64_byte_tx() public {
        bytes memory t64 = new bytes(64);
        Inclusion memory inc = include(t64, 6);
        vm.expectRevert(SableBridge.Tx64Bytes.selector);
        prove(inc, 0);
    }

    function test_revert_proof_too_long() public {
        Inclusion memory inc = depositTx(alice, 50_000, 6);
        bytes32[] memory longProof = new bytes32[](25);
        vm.expectRevert(SableBridge.ProofTooLong.selector);
        bridge.proveDeposit(inc.blockHash, inc.raw, longProof, 0, 0);
    }

    function test_revert_bad_merkle() public {
        Inclusion memory inc = depositTx(alice, 50_000, 6);
        vm.expectRevert(SableBridge.InvalidMerkleProof.selector);
        bridge.proveDeposit(inc.blockHash, inc.raw, inc.proof, inc.txIndex ^ 1, 0);
        bytes32[] memory p = inc.proof;
        p[0] = bytes32(uint256(p[0]) ^ 1);
        vm.expectRevert(SableBridge.InvalidMerkleProof.selector);
        bridge.proveDeposit(inc.blockHash, inc.raw, p, inc.txIndex, 0);
        // index beyond the proof height
        vm.expectRevert(SableBridge.InvalidMerkleProof.selector);
        bridge.proveDeposit(inc.blockHash, inc.raw, inc.proof, inc.txIndex + 8, 0);
        // tx bytes not in the block
        bytes memory other = oneOutputTx(999, p2wsh(scriptHashFor(alice)), 50_000);
        vm.expectRevert(SableBridge.InvalidMerkleProof.selector);
        bridge.proveDeposit(inc.blockHash, other, inc.proof, inc.txIndex, 0);
    }

    function test_revert_malformed_tx_in_block() public {
        bytes memory raw = abi.encodePacked(oneOutputTx(5, p2wsh(register(alice)), 50_000), uint8(0));
        Inclusion memory inc = include(raw, 6);
        vm.expectRevert(BtcLib.TxTrailingBytes.selector);
        prove(inc, 0);
    }

    function test_revert_vout_out_of_range() public {
        Inclusion memory inc = depositTx(alice, 50_000, 6);
        vm.expectRevert(SableBridge.VoutOutOfRange.selector);
        prove(inc, 2);
    }

    function test_revert_not_p2wsh() public {
        Inclusion memory inc = depositTx(alice, 50_000, 6);
        vm.expectRevert(SableBridge.NotP2WSH.selector);
        prove(inc, 1); // the P2WPKH change output
    }

    function test_revert_script_not_registered() public {
        bytes32 sh = keccak256("nobody");
        Inclusion memory inc = include(oneOutputTx(77, p2wsh(sh), 50_000), 6);
        vm.expectRevert(abi.encodeWithSelector(SableBridge.ScriptNotRegistered.selector, sh));
        prove(inc, 0);
    }

    function test_revert_double_prove() public {
        Inclusion memory inc = depositTx(alice, 50_000, 6);
        attest(HUGE_RESERVE);
        uint256 id = prove(inc, 0);
        vm.expectRevert(abi.encodeWithSelector(SableBridge.AlreadyProven.selector, id));
        prove(inc, 0);
        assertEq(sats.balanceOf(alice), 50_000);
    }

    function test_double_prove_of_queued_and_overcap_also_reverts() public {
        Inclusion memory big = depositTx(alice, 20_000_000, 6);
        uint256 id = prove(big, 0);
        vm.expectRevert(abi.encodeWithSelector(SableBridge.AlreadyProven.selector, id));
        prove(big, 0);
    }

    function test_revert_below_min_deposit() public {
        Inclusion memory inc = depositTx(alice, 9_999, 6);
        vm.expectRevert(abi.encodeWithSelector(SableBridge.BelowMinDeposit.selector, 9_999, 10_000));
        prove(inc, 0);
        Inclusion memory ok = depositTx(alice, 10_000, 6);
        attest(HUGE_RESERVE);
        prove(ok, 0);
        assertEq(sats.balanceOf(alice), 10_000);
    }

    function test_two_outputs_same_tx_both_provable() public {
        bytes32 sa = register(alice);
        bytes32 sb = register(bob);
        bytes[] memory s = new bytes[](2);
        uint64[] memory v = new uint64[](2);
        s[0] = p2wsh(sa);
        s[1] = p2wsh(sb);
        v[0] = 30_000;
        v[1] = 40_000;
        Inclusion memory inc = include(buildTx(4242, 1, s, v), 6);
        attest(HUGE_RESERVE);
        prove(inc, 0);
        prove(inc, 1);
        assertEq(sats.balanceOf(alice), 30_000);
        assertEq(sats.balanceOf(bob), 40_000);
    }

    // ------------------------------------------------------------------ caps

    function test_per_deposit_cap_boundary() public {
        Inclusion memory atCap = depositTx(alice, 10_000_000, 6);
        attest(HUGE_RESERVE);
        prove(atCap, 0);
        assertEq(sats.balanceOf(alice), 10_000_000);
        Inclusion memory over = depositTx(alice, 10_000_001, 6);
        vm.expectEmit(true, true, false, true, address(bridge));
        emit SableBridge.DepositOverCap(2, alice, 10_000_001);
        uint256 id = prove(over, 0);
        assertEq(uint8(bridge.getDeposit(id).state), uint8(SableBridge.DepositState.OverCap));
        assertEq(sats.balanceOf(alice), 10_000_000);
        assertEq(bridge.overCapUnrefundedSats(), 10_000_001);
        vm.expectRevert(SableBridge.NotQueued.selector);
        bridge.mintQueued(id);
    }

    function test_overcap_refund_flow() public {
        Inclusion memory over = depositTx(alice, 30_000_000, 6);
        uint256 id = prove(over, 0);
        vm.expectRevert(SableBridge.NotDepositor.selector);
        vm.prank(bob);
        bridge.setRefundScript(id, P2WPKH_SCRIPT, 5_000);
        vm.startPrank(alice);
        vm.expectRevert(SableBridge.BadWithdrawalScript.selector);
        bridge.setRefundScript(id, hex"6a0101", 5_000);
        vm.expectRevert(SableBridge.FeeTooHigh.selector);
        bridge.setRefundScript(id, P2WPKH_SCRIPT, 30_000_000);
        bridge.setRefundScript(id, P2WPKH_SCRIPT, 5_000);
        vm.expectRevert(SableBridge.RefundAlreadySet.selector);
        bridge.setRefundScript(id, P2WPKH_SCRIPT, 1);
        vm.stopPrank();

        bytes[] memory s = new bytes[](1);
        uint64[] memory v = new uint64[](1);
        s[0] = P2WPKH_SCRIPT;
        v[0] = 30_000_000 - 5_001;
        Inclusion memory under = include(payoutTx(s, v), 6);
        vm.expectRevert(
            abi.encodeWithSelector(SableBridge.Underpaid.selector, id, 30_000_000 - 5_001, 30_000_000 - 5_000)
        );
        bridge.proveRefund(id, under.blockHash, under.raw, under.proof, under.txIndex, 0, reservePrev());
        v[0] = 30_000_000 - 5_000;
        Inclusion memory paid = include(payoutTx(s, v), 6);
        bridge.proveRefund(id, paid.blockHash, paid.raw, paid.proof, paid.txIndex, 0, reservePrev());
        assertEq(uint8(bridge.getDeposit(id).state), uint8(SableBridge.DepositState.Refunded));
        assertEq(bridge.overCapUnrefundedSats(), 0);
        assertEq(sats.totalSupply(), 0);
        vm.expectRevert(SableBridge.NotOverCap.selector);
        bridge.proveRefund(id, paid.blockHash, paid.raw, paid.proof, paid.txIndex, 0, reservePrev());
    }

    function test_refund_requires_script_set_and_matching() public {
        uint256 id = prove(depositTx(alice, 30_000_000, 6), 0);
        bytes[] memory s = new bytes[](1);
        uint64[] memory v = new uint64[](1);
        s[0] = P2WPKH_SCRIPT;
        v[0] = 30_000_000;
        Inclusion memory inc = include(payoutTx(s, v), 6);
        vm.expectRevert(SableBridge.RefundNotSet.selector);
        bridge.proveRefund(id, inc.blockHash, inc.raw, inc.proof, inc.txIndex, 0, reservePrev());
        vm.prank(alice);
        bridge.setRefundScript(id, abi.encodePacked(hex"0014", bytes20(keccak256("other"))), 0);
        vm.expectRevert(abi.encodeWithSelector(SableBridge.ScriptMismatch.selector, id));
        bridge.proveRefund(id, inc.blockHash, inc.raw, inc.proof, inc.txIndex, 0, reservePrev());
        vm.expectRevert(SableBridge.VoutOutOfRange.selector);
        bridge.proveRefund(id, inc.blockHash, inc.raw, inc.proof, inc.txIndex, 3, reservePrev());
    }

    function test_global_supply_cap_queues() public {
        SableBridge.Params memory prm = defaultParams();
        prm.globalSupplyCapSats = 1_000_000;
        vm.prank(governor);
        bridge.setParams(prm);
        depositAndProve(alice, 900_000);
        uint256 id = depositAndProve(alice, 100_001);
        assertEq(uint8(bridge.getDeposit(id).state), uint8(SableBridge.DepositState.Queued));
        assertEq(uint8(bridge.mintBlocker(100_001)), uint8(SableBridge.MintBlocker.SupplyCap));
        assertEq(bridge.mintHeadroom(), 100_000);
        prm.globalSupplyCapSats = 1_000_001;
        vm.prank(governor);
        bridge.setParams(prm);
        bridge.mintQueued(id);
        assertEq(sats.totalSupply(), 1_000_001);
    }

    // ------------------------------------------------------------------ token bucket

    function _smallBucket() internal {
        SableBridge.Params memory prm = defaultParams();
        prm.mintLimitPer24hSats = 2_000_000; // bucket capacity 1,000,000
        prm.perDepositCapSats = 1_000_000;
        vm.prank(governor);
        bridge.setParams(prm);
    }

    function test_bucket_refill_exact_boundary() public {
        _smallBucket();
        assertEq(bridge.availableMintCapacity(), 1_000_000);
        depositAndProve(alice, 600_000);
        assertEq(bridge.availableMintCapacity(), 400_000);
        uint256 id = depositAndProve(alice, 500_000);
        assertEq(uint8(bridge.getDeposit(id).state), uint8(SableBridge.DepositState.Queued));
        assertEq(bridge.queuedSats(), 500_000);
        uint256 t0 = bridge.bucketUpdatedAt();
        // refill is 1,000,000 sats per 86,400 s: 100,000 more needs exactly 8,640 s
        vm.warp(t0 + 8_639);
        attest(HUGE_RESERVE);
        assertEq(bridge.availableMintCapacity(), 400_000 + (uint256(8_639) * 1_000_000) / 86_400);
        vm.expectRevert(abi.encodeWithSelector(SableBridge.MintBlocked.selector, SableBridge.MintBlocker.RateLimit));
        bridge.mintQueued(id);
        vm.warp(t0 + 8_640);
        assertEq(bridge.availableMintCapacity(), 500_000);
        bridge.mintQueued(id);
        assertEq(bridge.availableMintCapacity(), 0);
        assertEq(bridge.queuedSats(), 0);
        assertEq(sats.balanceOf(alice), 1_100_000);
        vm.expectRevert(SableBridge.NotQueued.selector);
        bridge.mintQueued(id);
    }

    function test_bucket_caps_at_capacity() public {
        _smallBucket();
        depositAndProve(alice, 1_000_000);
        assertEq(bridge.availableMintCapacity(), 0);
        vm.warp(block.timestamp + 10 days);
        assertEq(bridge.availableMintCapacity(), 1_000_000);
    }

    function test_rolling_24h_never_exceeds_limit() public {
        _smallBucket();
        uint256 start = block.timestamp;
        depositAndProve(alice, 1_000_000); // drains the full bucket
        vm.warp(start + 24 hours - 1);
        attest(HUGE_RESERVE);
        // within the same 24 h window at most capacity refilled: 999,988 more
        uint256 avail = bridge.availableMintCapacity();
        assertEq(avail, (uint256(24 hours - 1) * 1_000_000) / 86_400);
        assertLe(1_000_000 + avail, 2_000_000);
    }

    function test_limit_change_settles_bucket() public {
        _smallBucket();
        depositAndProve(alice, 300_000);
        SableBridge.Params memory prm = defaultParams();
        prm.mintLimitPer24hSats = 1_000_000; // capacity 500,000 < current level 700,000
        prm.perDepositCapSats = 500_000;
        vm.prank(governor);
        bridge.setParams(prm);
        assertEq(bridge.availableMintCapacity(), 500_000);
    }

    // ------------------------------------------------------------------ reserve health

    function test_reserve_unhealthy_queues_then_mints() public {
        Inclusion memory inc = depositTx(alice, 100_000, 6);
        depositAndProve(bob, 40_000); // supply 40,000
        attest(39_999);
        assertFalse(ledger.reserveHealthy());
        uint256 id = prove(inc, 0);
        assertEq(uint8(bridge.getDeposit(id).state), uint8(SableBridge.DepositState.Queued));
        assertEq(uint8(bridge.mintBlocker(100_000)), uint8(SableBridge.MintBlocker.ReserveUnhealthy));
        attest(40_000);
        assertTrue(ledger.reserveHealthy());
        bridge.mintQueued(id);
        assertEq(sats.balanceOf(alice), 100_000);
    }

    function test_reserve_stale_attestation_queues() public {
        Inclusion memory inc = depositTx(alice, 100_000, 6);
        vm.warp(block.timestamp + 2 hours + 1);
        assertFalse(ledger.reserveHealthy());
        uint256 id = prove(inc, 0);
        assertEq(uint8(bridge.getDeposit(id).state), uint8(SableBridge.DepositState.Queued));
        attest(HUGE_RESERVE);
        bridge.mintQueued(id);
    }

    function test_reserve_unconfirmed_attestation_block_unhealthy() public {
        uint256 h = relay().bestHeight();
        bytes32 bh = relay().blockHashAt(h);
        vm.prank(attester);
        ledger.attest(h, bh, HUGE_RESERVE, bytes32(0)); // 1 confirmation
        assertFalse(ledger.reserveHealthy());
        (bool exists, bool covered, bool confirmed, bool fresh,,) = ledger.reserveStatus();
        assertTrue(exists && covered && fresh);
        assertFalse(confirmed);
        mine(5);
        assertTrue(ledger.reserveHealthy());
    }

    function test_reserve_counts_unpaid_withdrawals() public {
        depositAndProve(alice, 500_000);
        vm.prank(alice);
        bridge.requestWithdrawal(P2WPKH_SCRIPT, 200_000, 1_000);
        // supply 300,000 + unpaid 200,000 = 500,000 owed
        attest(499_999);
        assertFalse(ledger.reserveHealthy());
        attest(500_000);
        assertTrue(ledger.reserveHealthy());
        assertEq(ledger.liabilities(), 500_000);
    }

    // ------------------------------------------------------------------ withdrawals + payouts

    function test_withdrawal_script_patterns() public {
        depositAndProve(alice, 5_000_000);
        bytes[5] memory good = [
            bytes(hex"0014751e76e8199196d454941c45d1b3a323f1433bd6"),
            bytes(hex"00201863143c14c5166804bd19203356da136c985678cd4d27a1b8c6329604903262"),
            bytes(hex"51200f9dab1a72f7c48da8a1df2f913bef649bfc0d77072dffd11329b8048293d7a3"),
            bytes(hex"76a914751e76e8199196d454941c45d1b3a323f1433bd688ac"),
            bytes(hex"a914751e76e8199196d454941c45d1b3a323f1433bd687")
        ];
        vm.startPrank(alice);
        for (uint256 i = 0; i < 5; ++i) {
            bridge.requestWithdrawal(good[i], 20_000, 1_000);
        }
        bytes[6] memory bad = [
            bytes(hex"6a0401020304"),
            bytes(hex"5220aabbccddeeff00112233445566778899aabbccddeeff00112233445566778899"),
            bytes(hex"0014751e76e8199196d454941c45d1b3a323f1433b"),
            bytes(hex"76a914751e76e8199196d454941c45d1b3a323f1433bd688ad"),
            bytes(hex"21025476c2e83188368da1ff3e292e7acafcdb3566bb0ad253f62fc70f07aeee6357ac"),
            bytes("")
        ];
        for (uint256 i = 0; i < 6; ++i) {
            vm.expectRevert(SableBridge.BadWithdrawalScript.selector);
            bridge.requestWithdrawal(bad[i], 20_000, 1_000);
        }
        vm.stopPrank();
        assertEq(bridge.withdrawalCount(), 5);
        assertEq(bridge.unpaidWithdrawalSats(), 100_000);
        assertEq(sats.balanceOf(alice), 4_900_000);
        assertEq(bridge.totalBurned(), 100_000);
    }

    function test_withdrawal_reverts() public {
        depositAndProve(alice, 100_000);
        vm.startPrank(alice);
        vm.expectRevert(SableBridge.BelowMinWithdrawal.selector);
        bridge.requestWithdrawal(P2WPKH_SCRIPT, 19_999, 0);
        vm.expectRevert(SableBridge.FeeTooHigh.selector);
        bridge.requestWithdrawal(P2WPKH_SCRIPT, 20_000, 20_000);
        vm.expectRevert(abi.encodeWithSelector(IERC20Errors.ERC20InsufficientBalance.selector, alice, 100_000, 100_001));
        bridge.requestWithdrawal(P2WPKH_SCRIPT, 100_001, 0);
        vm.stopPrank();
    }

    function _withdraw(address who, bytes memory script, uint64 amount, uint64 fee) internal returns (uint256 id) {
        vm.prank(who);
        id = bridge.requestWithdrawal(script, amount, fee);
    }

    function test_payout_batch_and_reverts() public {
        depositAndProve(alice, 1_000_000);
        bytes memory sb = hex"76a914751e76e8199196d454941c45d1b3a323f1433bd688ac";
        uint256 w1 = _withdraw(alice, P2WPKH_SCRIPT, 100_000, 2_000);
        uint256 w2 = _withdraw(alice, sb, 50_000, 1_000);
        bytes[] memory s = new bytes[](3);
        uint64[] memory v = new uint64[](3);
        s[0] = P2WPKH_SCRIPT;
        v[0] = 98_000;
        s[1] = hex"0014aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"; // change
        v[1] = 1;
        s[2] = sb;
        v[2] = 49_000;
        Inclusion memory inc = include(payoutTx(s, v), 6);
        uint256[] memory ids = new uint256[](2);
        uint32[] memory vouts = new uint32[](2);
        ids[0] = w1;
        ids[1] = w2;
        vouts[0] = 0;
        vouts[1] = 2;

        vm.expectRevert(SableBridge.LengthMismatch.selector);
        bridge.provePayout(ids, inc.blockHash, inc.raw, inc.proof, inc.txIndex, one32(0), reservePrev());
        vm.expectRevert(SableBridge.BadBatchSize.selector);
        bridge.provePayout(
            new uint256[](0), inc.blockHash, inc.raw, inc.proof, inc.txIndex, new uint32[](0), reservePrev()
        );
        uint32[] memory rev = new uint32[](2);
        rev[0] = 2;
        rev[1] = 0;
        uint256[] memory idsRev = new uint256[](2);
        idsRev[0] = w2;
        idsRev[1] = w1;
        vm.expectRevert(SableBridge.VoutsNotIncreasing.selector);
        bridge.provePayout(idsRev, inc.blockHash, inc.raw, inc.proof, inc.txIndex, rev, reservePrev());
        vm.expectRevert(abi.encodeWithSelector(SableBridge.ScriptMismatch.selector, w1));
        bridge.provePayout(one(w1), inc.blockHash, inc.raw, inc.proof, inc.txIndex, one32(1), reservePrev());
        vm.expectRevert(abi.encodeWithSelector(SableBridge.NotPending.selector, 99));
        bridge.provePayout(one(99), inc.blockHash, inc.raw, inc.proof, inc.txIndex, one32(0), reservePrev());
        vm.expectRevert(SableBridge.VoutOutOfRange.selector);
        bridge.provePayout(one(w1), inc.blockHash, inc.raw, inc.proof, inc.txIndex, one32(3), reservePrev());

        bridge.provePayout(ids, inc.blockHash, inc.raw, inc.proof, inc.txIndex, vouts, reservePrev());
        assertEq(uint8(bridge.getWithdrawal(w1).state), uint8(SableBridge.WithdrawalState.Paid));
        assertEq(uint8(bridge.getWithdrawal(w2).state), uint8(SableBridge.WithdrawalState.Paid));
        assertEq(bridge.getWithdrawal(w1).paidTxid, BtcLib.hash256(inc.raw));
        assertEq(bridge.unpaidWithdrawalSats(), 0);
        assertEq(bridge.withdrawalCursor(), 3);
        // the same outputs cannot be reused
        vm.expectRevert(SableBridge.OutputAlreadyUsed.selector);
        bridge.provePayout(one(w1), inc.blockHash, inc.raw, inc.proof, inc.txIndex, one32(0), reservePrev());
    }

    function test_payout_underpaid_and_unconfirmed() public {
        depositAndProve(alice, 1_000_000);
        uint256 w = _withdraw(alice, P2WPKH_SCRIPT, 100_000, 2_000);
        bytes[] memory s = new bytes[](1);
        uint64[] memory v = new uint64[](1);
        s[0] = P2WPKH_SCRIPT;
        v[0] = 97_999;
        Inclusion memory inc = include(payoutTx(s, v), 6);
        vm.expectRevert(abi.encodeWithSelector(SableBridge.Underpaid.selector, w, 97_999, 98_000));
        bridge.provePayout(one(w), inc.blockHash, inc.raw, inc.proof, inc.txIndex, one32(0), reservePrev());
        v[0] = 98_000;
        Inclusion memory early = include(payoutTx(s, v), 5);
        vm.expectRevert(abi.encodeWithSelector(SableBridge.InsufficientConfirmations.selector, 5, 6));
        bridge.provePayout(one(w), early.blockHash, early.raw, early.proof, early.txIndex, one32(0), reservePrev());
        mine(1);
        bridge.provePayout(one(w), early.blockHash, early.raw, early.proof, early.txIndex, one32(0), reservePrev());
        // a second output to the same script cannot pay the already-paid withdrawal again (B6)
        vm.expectRevert(abi.encodeWithSelector(SableBridge.NotPending.selector, w));
        bridge.provePayout(one(w), inc.blockHash, inc.raw, inc.proof, inc.txIndex, one32(0), reservePrev());
    }

    function test_payout_batch_too_large() public {
        uint256[] memory ids = new uint256[](65);
        uint32[] memory vouts = new uint32[](65);
        vm.expectRevert(SableBridge.BadBatchSize.selector);
        bridge.provePayout(ids, bytes32(0), "", new bytes32[](0), 0, vouts, reservePrev());
    }

    // ------------------------------------------------------------------ payout funding (reserve inputs)

    function _onePayout(uint64 paid) internal pure returns (bytes[] memory s, uint64[] memory v) {
        s = new bytes[](1);
        v = new uint64[](1);
        s[0] = P2WPKH_SCRIPT;
        v[0] = paid;
    }

    function _prev(bytes memory a) internal pure returns (bytes[] memory p) {
        p = new bytes[](1);
        p[0] = a;
    }

    function _prev(bytes memory a, bytes memory b) internal pure returns (bytes[] memory p) {
        p = new bytes[](2);
        p[0] = a;
        p[1] = b;
    }

    /// @dev Funding tx paying `script` (output 0) and a declared reserve script (output 1).
    function _fund(uint256 salt, bytes memory script) internal returns (bytes memory) {
        reserveFundingTx(); // declares the reserve script
        bytes[] memory s = new bytes[](2);
        uint64[] memory v = new uint64[](2);
        s[0] = script;
        v[0] = 500_000;
        s[1] = reserveScript();
        v[1] = 500_000;
        return buildTx(salt, 1, s, v);
    }

    function test_payout_funded_only_by_deposit_outputs() public {
        // the deposit transaction itself is the previous tx: the payout spends alice's deposit output
        Inclusion memory dep = depositTx(alice, 1_000_000, 6);
        attest(HUGE_RESERVE);
        prove(dep, 0);
        uint256 w = _withdraw(alice, P2WPKH_SCRIPT, 100_000, 2_000);
        (bytes[] memory s, uint64[] memory v) = _onePayout(98_000);
        Inclusion memory inc = include(payoutTxFrom(dep.raw, 1, s, v), 6);
        bridge.provePayout(one(w), inc.blockHash, inc.raw, inc.proof, inc.txIndex, one32(0), _prev(dep.raw));
        assertEq(uint8(bridge.getWithdrawal(w).state), uint8(SableBridge.WithdrawalState.Paid));
    }

    function test_payout_funded_only_by_declared_reserve_script() public {
        depositAndProve(alice, 1_000_000);
        uint256 w = _withdraw(alice, P2WPKH_SCRIPT, 100_000, 2_000);
        bytes memory fund = _fund(1, reserveScript()); // both outputs pay the declared reserve script
        (bytes[] memory s, uint64[] memory v) = _onePayout(98_000);
        Inclusion memory inc = include(payoutTxFrom(fund, 2, s, v), 6);
        bridge.provePayout(one(w), inc.blockHash, inc.raw, inc.proof, inc.txIndex, one32(0), _prev(fund));
        assertEq(uint8(bridge.getWithdrawal(w).state), uint8(SableBridge.WithdrawalState.Paid));
    }

    function test_payout_inputs_from_two_prev_txs_any_order() public {
        Inclusion memory dep = depositTx(alice, 1_000_000, 6);
        attest(HUGE_RESERVE);
        prove(dep, 0);
        uint256 w = _withdraw(alice, P2WPKH_SCRIPT, 100_000, 2_000);
        bytes memory fund = reserveFundingTx();
        // two inputs from two different previous transactions
        bytes memory raw = abi.encodePacked(
            le32(2), varint(2), BtcLib.hash256(fund), le32(0), uint8(0), hex"ffffffff", BtcLib.hash256(dep.raw)
        );
        raw = abi.encodePacked(
            raw, le32(0), uint8(0), hex"ffffffff", varint(1), le64(98_000), varint(22), P2WPKH_SCRIPT, le32(0)
        );
        Inclusion memory inc = include(raw, 6);
        // prevTxs in the "wrong" order, plus one unused entry
        bytes[] memory p = new bytes[](3);
        p[0] = dep.raw;
        p[1] = _fund(77, reserveScript());
        p[2] = fund;
        bridge.provePayout(one(w), inc.blockHash, inc.raw, inc.proof, inc.txIndex, one32(0), p);
        assertEq(uint8(bridge.getWithdrawal(w).state), uint8(SableBridge.WithdrawalState.Paid));
    }

    /// The accounting hole this closes: anyone (here the withdrawer) pays the withdrawal script from coins
    /// outside the reserve. Without the input check this marked the withdrawal Paid and dropped it from the
    /// liabilities while the reserve kept the BTC.
    function test_revert_payout_not_funded_by_reserve() public {
        depositAndProve(alice, 1_000_000);
        uint256 w = _withdraw(alice, P2WPKH_SCRIPT, 100_000, 2_000);
        uint256 unpaid = bridge.unpaidWithdrawalSats();
        bytes memory outsider = _fund(2, p2wpkh(bytes20(keccak256("alice's own wallet"))));
        (bytes[] memory s, uint64[] memory v) = _onePayout(100_000);

        // only an outsider output
        Inclusion memory inc = include(payoutTxFrom(outsider, 1, s, v), 6);
        vm.expectRevert(abi.encodeWithSelector(SableBridge.InputNotReserve.selector, 0));
        bridge.provePayout(one(w), inc.blockHash, inc.raw, inc.proof, inc.txIndex, one32(0), _prev(outsider));

        // a reserve input next to an outsider input is refused as well (input 0 is the outsider output)
        Inclusion memory mixed = include(payoutTxFrom(outsider, 2, s, v), 6);
        vm.expectRevert(abi.encodeWithSelector(SableBridge.InputNotReserve.selector, 0));
        bridge.provePayout(one(w), mixed.blockHash, mixed.raw, mixed.proof, mixed.txIndex, one32(0), _prev(outsider));

        // an unregistered P2WSH looks like a deposit script but is not one
        bytes memory fake = _fund(3, p2wsh(sha256("not registered")));
        Inclusion memory f = include(payoutTxFrom(fake, 1, s, v), 6);
        vm.expectRevert(abi.encodeWithSelector(SableBridge.InputNotReserve.selector, 0));
        bridge.provePayout(one(w), f.blockHash, f.raw, f.proof, f.txIndex, one32(0), _prev(fake));

        assertEq(uint8(bridge.getWithdrawal(w).state), uint8(SableBridge.WithdrawalState.Pending));
        assertEq(bridge.unpaidWithdrawalSats(), unpaid);
        // the custodians' reserve-funded payout still works afterwards
        Inclusion memory ok = include(payoutTx(s, v), 6);
        bridge.provePayout(one(w), ok.blockHash, ok.raw, ok.proof, ok.txIndex, one32(0), reservePrev());
        assertEq(bridge.unpaidWithdrawalSats(), unpaid - 100_000);
    }

    function test_revert_payout_prev_tx_evidence() public {
        depositAndProve(alice, 1_000_000);
        uint256 w = _withdraw(alice, P2WPKH_SCRIPT, 100_000, 2_000);
        (bytes[] memory s, uint64[] memory v) = _onePayout(98_000);
        Inclusion memory inc = include(payoutTx(s, v), 6);
        bytes memory fund = reserveFunding;

        vm.expectRevert(SableBridge.BadPrevTxCount.selector);
        bridge.provePayout(one(w), inc.blockHash, inc.raw, inc.proof, inc.txIndex, one32(0), new bytes[](0));
        bytes[] memory many = new bytes[](65);
        for (uint256 i = 0; i < 65; ++i) {
            many[i] = fund;
        }
        vm.expectRevert(SableBridge.BadPrevTxCount.selector);
        bridge.provePayout(one(w), inc.blockHash, inc.raw, inc.proof, inc.txIndex, one32(0), many);

        // a previous tx that is not the spent one (its txid differs), and a tampered copy of the right one
        bytes[] memory other = _prev(_fund(4, reserveScript()));
        vm.expectRevert(abi.encodeWithSelector(SableBridge.PrevTxMissing.selector, 0));
        bridge.provePayout(one(w), inc.blockHash, inc.raw, inc.proof, inc.txIndex, one32(0), other);
        bytes memory tampered = bytes.concat(fund);
        tampered[tampered.length - 5] = bytes1(uint8(tampered[tampered.length - 5]) ^ 1);
        vm.expectRevert(abi.encodeWithSelector(SableBridge.PrevTxMissing.selector, 0));
        bridge.provePayout(one(w), inc.blockHash, inc.raw, inc.proof, inc.txIndex, one32(0), _prev(tampered));

        bridge.provePayout(one(w), inc.blockHash, inc.raw, inc.proof, inc.txIndex, one32(0), _prev(fund));
    }

    function test_revert_payout_prev_output_missing() public {
        depositAndProve(alice, 1_000_000);
        uint256 w = _withdraw(alice, P2WPKH_SCRIPT, 100_000, 2_000);
        (bytes[] memory s, uint64[] memory v) = _onePayout(98_000);
        bytes memory fund = reserveFundingTx();
        // the payout spends output 2 of a 2-output tx: no such output
        uint32[] memory vs = new uint32[](1);
        vs[0] = 2;
        Inclusion memory bad = include(spendTx(9, BtcLib.hash256(fund), vs, s, v), 6);
        vm.expectRevert(abi.encodeWithSelector(SableBridge.InputNotReserve.selector, 0));
        bridge.provePayout(one(w), bad.blockHash, bad.raw, bad.proof, bad.txIndex, one32(0), _prev(fund));

        // the second input's tx is missing from the list
        Inclusion memory two = include(
            abi.encodePacked(
                le32(2),
                varint(2),
                BtcLib.hash256(fund),
                le32(0),
                uint8(0),
                hex"ffffffff",
                keccak256("unknown"),
                le32(0),
                uint8(0),
                hex"ffffffff",
                varint(1),
                le64(98_000),
                varint(22),
                P2WPKH_SCRIPT,
                le32(0)
            ),
            6
        );
        vm.expectRevert(abi.encodeWithSelector(SableBridge.PrevTxMissing.selector, 1));
        bridge.provePayout(one(w), two.blockHash, two.raw, two.proof, two.txIndex, one32(0), _prev(fund, fund));
    }

    function test_revert_refund_not_funded_by_reserve() public {
        uint256 id = prove(depositTx(alice, 30_000_000, 6), 0);
        vm.prank(alice);
        bridge.setRefundScript(id, P2WPKH_SCRIPT, 5_000);
        bytes memory outsider = _fund(5, p2wpkh(bytes20(keccak256("someone else"))));
        (bytes[] memory s, uint64[] memory v) = _onePayout(30_000_000);
        Inclusion memory inc = include(payoutTxFrom(outsider, 1, s, v), 6);
        vm.expectRevert(abi.encodeWithSelector(SableBridge.InputNotReserve.selector, 0));
        bridge.proveRefund(id, inc.blockHash, inc.raw, inc.proof, inc.txIndex, 0, _prev(outsider));
        assertEq(uint8(bridge.getDeposit(id).state), uint8(SableBridge.DepositState.OverCap));
    }

    // ------------------------------------------------------------------ SLA / overdue

    function test_overdue_stops_minting_until_paid() public {
        depositAndProve(alice, 1_000_000);
        uint256 w = _withdraw(alice, P2WPKH_SCRIPT, 100_000, 2_000);
        vm.warp(block.timestamp + 24 hours);
        assertFalse(bridge.anyOverdue());
        vm.warp(block.timestamp + 1);
        assertTrue(bridge.anyOverdue());
        assertTrue(bridge.isOverdue(w));
        attest(HUGE_RESERVE);
        uint256 id = depositAndProve(bob, 50_000);
        assertEq(uint8(bridge.getDeposit(id).state), uint8(SableBridge.DepositState.Queued));
        vm.expectRevert(
            abi.encodeWithSelector(SableBridge.MintBlocked.selector, SableBridge.MintBlocker.WithdrawalOverdue)
        );
        bridge.mintQueued(id);
        bytes[] memory s = new bytes[](1);
        uint64[] memory v = new uint64[](1);
        s[0] = P2WPKH_SCRIPT;
        v[0] = 99_000;
        Inclusion memory inc = include(payoutTx(s, v), 6);
        bridge.provePayout(one(w), inc.blockHash, inc.raw, inc.proof, inc.txIndex, one32(0), reservePrev());
        assertFalse(bridge.anyOverdue());
        assertFalse(bridge.isOverdue(w));
        attest(HUGE_RESERVE);
        bridge.mintQueued(id);
        assertEq(sats.balanceOf(bob), 50_000);
    }

    function test_overdue_tracks_oldest_pending_out_of_order() public {
        depositAndProve(alice, 1_000_000);
        uint256 w1 = _withdraw(alice, P2WPKH_SCRIPT, 100_000, 2_000);
        vm.warp(block.timestamp + 10 hours);
        uint256 w2 = _withdraw(alice, hex"0014bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", 100_000, 2_000);
        // pay w2 first: cursor stays at w1
        bytes[] memory s = new bytes[](1);
        uint64[] memory v = new uint64[](1);
        s[0] = hex"0014bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
        v[0] = 98_000;
        Inclusion memory i2 = include(payoutTx(s, v), 6);
        bridge.provePayout(one(w2), i2.blockHash, i2.raw, i2.proof, i2.txIndex, one32(0), reservePrev());
        assertEq(bridge.withdrawalCursor(), 1);
        vm.warp(block.timestamp + 14 hours + 1);
        assertTrue(bridge.anyOverdue());
        s[0] = P2WPKH_SCRIPT;
        Inclusion memory i1 = include(payoutTx(s, v), 6);
        bridge.provePayout(one(w1), i1.blockHash, i1.raw, i1.proof, i1.txIndex, one32(0), reservePrev());
        assertEq(bridge.withdrawalCursor(), 3);
        assertFalse(bridge.anyOverdue());
        bridge.syncWithdrawalCursor(10);
        assertEq(bridge.withdrawalCursor(), 3);
    }

    // ------------------------------------------------------------------ pause

    function test_pause_scope() public {
        depositAndProve(alice, 1_000_000);
        uint256 w = _withdraw(alice, P2WPKH_SCRIPT, 100_000, 2_000);
        Inclusion memory dep = depositTx(bob, 70_000, 6);
        attest(HUGE_RESERVE);

        vm.prank(alice);
        vm.expectRevert(SableBridge.OnlyPauseGuardian.selector);
        bridge.pause();
        vm.prank(guardian);
        bridge.pause();
        assertTrue(bridge.paused());

        // proving still records, but queues instead of minting
        uint256 id = prove(dep, 0);
        assertEq(uint8(bridge.getDeposit(id).state), uint8(SableBridge.DepositState.Queued));
        assertEq(sats.balanceOf(bob), 0);
        vm.expectRevert(abi.encodeWithSelector(SableBridge.MintBlocked.selector, SableBridge.MintBlocker.Paused));
        bridge.mintQueued(id);
        // no new withdrawal requests (so no burns) while paused
        vm.prank(alice);
        vm.expectRevert(SableBridge.BridgePaused.selector);
        bridge.requestWithdrawal(P2WPKH_SCRIPT, 50_000, 0);
        // transfers between users are untouched
        vm.prank(alice);
        sats.transfer(bob, 1);
        // payouts remain provable while paused; the pending withdrawal is not cancelled
        bytes[] memory s = new bytes[](1);
        uint64[] memory v = new uint64[](1);
        s[0] = P2WPKH_SCRIPT;
        v[0] = 98_000;
        Inclusion memory inc = include(payoutTx(s, v), 6);
        bridge.provePayout(one(w), inc.blockHash, inc.raw, inc.proof, inc.txIndex, one32(0), reservePrev());
        assertEq(uint8(bridge.getWithdrawal(w).state), uint8(SableBridge.WithdrawalState.Paid));
        // guardian cannot extend an active pause
        vm.prank(guardian);
        vm.expectRevert(SableBridge.AlreadyPaused.selector);
        bridge.pause();
    }

    function test_pause_auto_expires() public {
        vm.prank(guardian);
        bridge.pause();
        uint256 until = bridge.pausedUntil();
        assertEq(until, block.timestamp + 14 days);
        vm.warp(until - 1);
        assertTrue(bridge.paused());
        vm.warp(until);
        assertFalse(bridge.paused());
        attest(HUGE_RESERVE);
        depositAndProve(alice, 50_000);
        assertEq(sats.balanceOf(alice), 50_000);
    }

    function test_only_governor_unpauses_and_renews() public {
        vm.prank(guardian);
        bridge.pause();
        vm.prank(guardian);
        vm.expectRevert(SableBridge.OnlyGovernor.selector);
        bridge.unpause();
        vm.prank(alice);
        vm.expectRevert(SableBridge.OnlyGovernor.selector);
        bridge.unpause();
        vm.prank(guardian);
        vm.expectRevert(SableBridge.OnlyGovernor.selector);
        bridge.renewPause();
        vm.warp(block.timestamp + 13 days);
        vm.prank(governor);
        bridge.renewPause();
        assertEq(bridge.pausedUntil(), block.timestamp + 14 days);
        vm.prank(governor);
        bridge.unpause();
        assertFalse(bridge.paused());
    }

    function test_guardian_management() public {
        address g2 = makeAddr("g2");
        vm.prank(alice);
        vm.expectRevert(SableBridge.OnlyGovernor.selector);
        bridge.setPauseGuardian(g2, true);
        vm.prank(governor);
        bridge.setPauseGuardian(g2, true);
        vm.prank(governor);
        bridge.setPauseGuardian(guardian, false);
        vm.prank(guardian);
        vm.expectRevert(SableBridge.OnlyPauseGuardian.selector);
        bridge.pause();
        vm.prank(g2);
        bridge.pause();
        vm.prank(governor);
        vm.expectRevert(SableBridge.ZeroAddress.selector);
        bridge.setPauseGuardian(address(0), true);
    }

    // ------------------------------------------------------------------ parameters

    function test_params_only_governor() public {
        SableBridge.Params memory prm = defaultParams();
        vm.prank(alice);
        vm.expectRevert(SableBridge.OnlyGovernor.selector);
        bridge.setParams(prm);
        vm.prank(guardian);
        vm.expectRevert(SableBridge.OnlyGovernor.selector);
        bridge.setParams(prm);
    }

    function _expectBound(SableBridge.Params memory prm, uint256 which) internal {
        vm.prank(governor);
        vm.expectRevert(abi.encodeWithSelector(SableBridge.ParamOutOfBounds.selector, which));
        bridge.setParams(prm);
    }

    function test_params_bounds() public {
        SableBridge.Params memory prm;
        prm = defaultParams();
        prm.minConf = 2;
        _expectBound(prm, 0);
        prm.minConf = 101;
        _expectBound(prm, 0);
        prm = defaultParams();
        prm.minDepositSats = 545;
        _expectBound(prm, 1);
        prm.minDepositSats = 1_000_001;
        _expectBound(prm, 1);
        prm = defaultParams();
        prm.perDepositCapSats = 99_999;
        _expectBound(prm, 2);
        prm = defaultParams();
        prm.mintLimitPer24hSats = 999_999;
        _expectBound(prm, 3);
        prm = defaultParams();
        prm.globalSupplyCapSats = 2_100_000_000_000_001;
        _expectBound(prm, 4);
        prm = defaultParams();
        prm.minWithdrawalSats = 10_000_001;
        _expectBound(prm, 5);
        prm = defaultParams();
        prm.payoutSlaSec = 59 minutes;
        _expectBound(prm, 6);
        prm = defaultParams();
        prm.pauseExpirySec = 31 days;
        _expectBound(prm, 7);
        prm = defaultParams();
        prm.minDepositSats = 1_000_000;
        prm.perDepositCapSats = 999_999;
        _expectBound(prm, 8);
        prm = defaultParams();
        prm.perDepositCapSats = 100_000_001;
        _expectBound(prm, 9);
        // the extremes of every range are accepted
        prm = SableBridge.Params(
            100,
            1_000_000,
            1_050_000_000_000_000,
            2_100_000_000_000_000,
            2_100_000_000_000_000,
            10_000_000,
            7 days,
            30 days
        );
        vm.prank(governor);
        bridge.setParams(prm);
        prm = SableBridge.Params(3, 546, 100_000, 1_000_000, 1_000_000, 546, 1 hours, 1 days);
        vm.prank(governor);
        bridge.setParams(prm);
        assertEq(bridge.minConf(), 3);
        assertEq(bridge.params().pauseExpirySec, 1 days);
    }

    function test_constructor_wiring_checks() public {
        address[] memory guardians = new address[](0);
        // sats whose BRIDGE is someone else
        SableSats otherSats = new SableSats("x", "y", address(0xBEEF));
        vm.expectRevert(SableBridge.WiringMismatch.selector);
        new SableBridge(
            IBtcHeaderRelay(address(relay())),
            IDepositRegistry(address(registry)),
            ISableSats(address(otherSats)),
            IReserveLedger(address(ledger)),
            governor,
            guardians,
            defaultParams()
        );
        vm.expectRevert(SableBridge.ZeroAddress.selector);
        new SableBridge(
            IBtcHeaderRelay(address(relay())),
            IDepositRegistry(address(registry)),
            ISableSats(address(sats)),
            IReserveLedger(address(ledger)),
            address(0),
            guardians,
            defaultParams()
        );
    }

    // ------------------------------------------------------------------ fuzz: amounts vs caps

    /// forge-config: default.fuzz.runs = 200
    function testFuzz_amounts_vs_caps(uint64 value) public {
        value = uint64(bound(value, 1, 50_000_000));
        Inclusion memory inc = depositTx(alice, value, 6);
        attest(HUGE_RESERVE);
        if (value < 10_000) {
            vm.expectRevert(abi.encodeWithSelector(SableBridge.BelowMinDeposit.selector, value, 10_000));
            prove(inc, 0);
            return;
        }
        uint256 id = prove(inc, 0);
        SableBridge.DepositState st = bridge.getDeposit(id).state;
        if (value > 10_000_000) {
            assertEq(uint8(st), uint8(SableBridge.DepositState.OverCap));
            assertEq(sats.totalSupply(), 0);
        } else {
            assertEq(uint8(st), uint8(SableBridge.DepositState.Minted));
            assertEq(sats.totalSupply(), value);
        }
    }
}
