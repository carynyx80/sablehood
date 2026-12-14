// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test, Vm} from "forge-std/Test.sol";
import {SableGovernor} from "../../src/gov/SableGovernor.sol";
import {IWotsVerifier} from "../../src/interfaces/IWotsVerifier.sol";
import {WotsVerifierStub, WotsVerifierWrongLeaves} from "./utils/WotsVerifierStub.sol";
import {GovTarget} from "./utils/GovTarget.sol";

contract SableGovernorTest is Test {
    SableGovernor gov;
    WotsVerifierStub ver;
    GovTarget target;
    GovTarget target2;

    address multisig = makeAddr("multisig");
    address vault = makeAddr("vault");
    address anyone = makeAddr("anyone");
    bytes32 constant ROOT = keccak256("guardian-root-1");
    bytes32 constant ROOT2 = keccak256("guardian-root-2");
    bytes32 constant ROOT3 = keccak256("guardian-root-3");
    uint64 constant STD = 48 hours;
    uint64 constant BRIDGE = 24 hours;

    event AllowlistEntry(address indexed target, bytes4 indexed selector, uint8 delayClass);
    event DelaysSet(uint64 standardDelay, uint64 bridgeUnpauseDelay);
    event Proposed(uint256 indexed id, address indexed target, bytes4 indexed selector, bytes callData, uint64 eta);
    event GuardianRotationProposed(uint256 indexed id, bytes32 indexed oldRoot, bytes32 indexed newRoot, uint64 eta);
    event Queued(uint256 indexed id, bytes32 indexed guardianRoot, uint32 leaf, uint64 eta);
    event Executed(uint256 indexed id, address indexed target, bytes4 indexed selector, bytes returnData);
    event Cancelled(uint256 indexed id, address indexed by, uint32 guardianLeaf, bool byGuardian);
    event KeyUsed(bytes32 indexed root, uint32 leaf, uint8 action);
    event GuardianRotated(bytes32 indexed oldRoot, bytes32 indexed newRoot, uint256 indexed id);
    event RootRetired(bytes32 indexed root);

    function setUp() public {
        vm.warp(1_700_000_000);
        ver = new WotsVerifierStub();
        // Predict the governor address so targets can store it.
        address predicted = vm.computeCreateAddress(address(this), vm.getNonce(address(this)) + 2);
        target = new GovTarget(predicted);
        target2 = new GovTarget(predicted);
        gov = new SableGovernor(multisig, ver, ROOT, vault, STD, BRIDGE, _entries());
        assertEq(address(gov), predicted);
    }

    function _entries() internal view returns (SableGovernor.AllowEntry[] memory e) {
        e = new SableGovernor.AllowEntry[](4);
        e[0] = SableGovernor.AllowEntry(address(target), GovTarget.setValue.selector, 0);
        e[1] = SableGovernor.AllowEntry(address(target), GovTarget.unpause.selector, 1);
        e[2] = SableGovernor.AllowEntry(address(target), GovTarget.fail.selector, 0);
        e[3] = SableGovernor.AllowEntry(address(target), GovTarget.reenter.selector, 0);
    }

    // ------------------------------------------------------------------ helpers
    function _propose(uint256 v) internal returns (uint256 id) {
        vm.prank(multisig);
        id = gov.propose(address(target), abi.encodeCall(GovTarget.setValue, (v)));
    }

    function _sign(bytes32 digest, bytes32 root, uint32 leaf) internal returns (bytes memory) {
        return ver.approve(digest, root, leaf);
    }

    function _queue(uint256 id, uint32 leaf) internal {
        bytes memory sig = _sign(gov.govDigest(id), gov.guardianRoot(), leaf);
        gov.queue(id, leaf, sig);
    }

    // ------------------------------------------------------------------ constructor
    function test_constructor_state() public view {
        assertEq(gov.multisig(), multisig);
        assertEq(address(gov.verifier()), address(ver));
        assertEq(gov.vault(), vault);
        assertEq(gov.guardianRoot(), ROOT);
        assertEq(gov.standardDelay(), STD);
        assertEq(gov.bridgeUnpauseDelay(), BRIDGE);
        assertEq(gov.GOV_TAG(), keccak256("sablehood/v1/governor"));
        assertEq(gov.GOV_ROTATE_TAG(), keccak256("sablehood/v1/governor-rotate"));
        assertEq(gov.GOV_CANCEL_TAG(), keccak256("sablehood/v1/governor-cancel"));
        assertEq(gov.allowlistLength(), 5);
        SableGovernor.AllowEntry[] memory a = gov.allowlist();
        assertEq(a[4].target, address(gov));
        assertEq(a[4].selector, SableGovernor.setDelays.selector);
        assertTrue(gov.isAllowed(address(target), GovTarget.setValue.selector));
        assertTrue(gov.isAllowed(address(gov), SableGovernor.setDelays.selector));
        assertFalse(gov.isAllowed(address(target), GovTarget.notAllowed.selector));
        assertEq(gov.delayFor(address(target), GovTarget.setValue.selector), STD);
        assertEq(gov.delayFor(address(target), GovTarget.unpause.selector), BRIDGE);
    }

    function test_constructor_emits() public {
        SableGovernor.AllowEntry[] memory e = new SableGovernor.AllowEntry[](1);
        e[0] = SableGovernor.AllowEntry(address(target), GovTarget.setValue.selector, 1);
        vm.expectEmit(true, true, true, true);
        emit DelaysSet(STD, BRIDGE);
        vm.expectEmit(true, true, true, true);
        emit AllowlistEntry(address(target), GovTarget.setValue.selector, 1);
        new SableGovernor(multisig, ver, ROOT, vault, STD, BRIDGE, e);
    }

    function test_constructor_reverts() public {
        SableGovernor.AllowEntry[] memory none = new SableGovernor.AllowEntry[](0);
        vm.expectRevert(SableGovernor.ZeroAddress.selector);
        new SableGovernor(address(0), ver, ROOT, vault, STD, BRIDGE, none);
        vm.expectRevert(SableGovernor.ZeroAddress.selector);
        new SableGovernor(multisig, IWotsVerifier(address(0)), ROOT, vault, STD, BRIDGE, none);
        vm.expectRevert(SableGovernor.ZeroRoot.selector);
        new SableGovernor(multisig, ver, bytes32(0), vault, STD, BRIDGE, none);

        vm.expectRevert(
            abi.encodeWithSelector(SableGovernor.DelayOutOfBounds.selector, 24 hours - 1, 24 hours, 30 days)
        );
        new SableGovernor(multisig, ver, ROOT, vault, 24 hours - 1, BRIDGE, none);
        vm.expectRevert(abi.encodeWithSelector(SableGovernor.DelayOutOfBounds.selector, 30 days + 1, 24 hours, 30 days));
        new SableGovernor(multisig, ver, ROOT, vault, 30 days + 1, BRIDGE, none);
        vm.expectRevert(abi.encodeWithSelector(SableGovernor.DelayOutOfBounds.selector, 1 hours - 1, 1 hours, 30 days));
        new SableGovernor(multisig, ver, ROOT, vault, STD, 1 hours - 1, none);
        vm.expectRevert(abi.encodeWithSelector(SableGovernor.DelayOutOfBounds.selector, 30 days + 1, 1 hours, 30 days));
        new SableGovernor(multisig, ver, ROOT, vault, STD, 30 days + 1, none);
        // bounds inclusive
        new SableGovernor(multisig, ver, ROOT, vault, 24 hours, 1 hours, none);
        new SableGovernor(multisig, ver, ROOT, vault, 30 days, 30 days, none);

        SableGovernor.AllowEntry[] memory e = new SableGovernor.AllowEntry[](1);
        e[0] = SableGovernor.AllowEntry(vault, bytes4(0x12345678), 0);
        vm.expectRevert(abi.encodeWithSelector(SableGovernor.ForbiddenTarget.selector, vault));
        new SableGovernor(multisig, ver, ROOT, vault, STD, BRIDGE, e);

        e[0] = SableGovernor.AllowEntry(address(0), bytes4(0x12345678), 0);
        vm.expectRevert(SableGovernor.ZeroAddress.selector);
        new SableGovernor(multisig, ver, ROOT, vault, STD, BRIDGE, e);

        e[0] = SableGovernor.AllowEntry(address(target), bytes4(0x12345678), 2);
        vm.expectRevert(abi.encodeWithSelector(SableGovernor.BadDelayClass.selector, 2));
        new SableGovernor(multisig, ver, ROOT, vault, STD, BRIDGE, e);

        // self as target
        address next = vm.computeCreateAddress(address(this), vm.getNonce(address(this)));
        e[0] = SableGovernor.AllowEntry(next, bytes4(0x12345678), 0);
        vm.expectRevert(abi.encodeWithSelector(SableGovernor.ForbiddenTarget.selector, next));
        new SableGovernor(multisig, ver, ROOT, vault, STD, BRIDGE, e);

        SableGovernor.AllowEntry[] memory d = new SableGovernor.AllowEntry[](2);
        d[0] = SableGovernor.AllowEntry(address(target), bytes4(0x12345678), 0);
        d[1] = SableGovernor.AllowEntry(address(target), bytes4(0x12345678), 1);
        vm.expectRevert(
            abi.encodeWithSelector(SableGovernor.DuplicateEntry.selector, address(target), bytes4(0x12345678))
        );
        new SableGovernor(multisig, ver, ROOT, vault, STD, BRIDGE, d);

        WotsVerifierWrongLeaves wl = new WotsVerifierWrongLeaves();
        vm.expectRevert(SableGovernor.VerifierMismatch.selector);
        new SableGovernor(multisig, wl, ROOT, vault, STD, BRIDGE, none);
    }

    function test_constructor_zeroVaultAllowed() public {
        SableGovernor.AllowEntry[] memory none = new SableGovernor.AllowEntry[](0);
        SableGovernor g = new SableGovernor(multisig, ver, ROOT, address(0), STD, BRIDGE, none);
        assertEq(g.vault(), address(0));
    }

    // ------------------------------------------------------------------ propose
    function test_propose_storesAndEmits() public {
        bytes memory cd = abi.encodeCall(GovTarget.setValue, (7));
        uint64 eta = uint64(block.timestamp) + STD;
        vm.expectEmit(true, true, true, true);
        emit Proposed(1, address(target), GovTarget.setValue.selector, cd, eta);
        vm.prank(multisig);
        uint256 id = gov.propose(address(target), cd);
        assertEq(id, 1);
        assertEq(gov.proposalCount(), 1);
        SableGovernor.Proposal memory p = gov.getProposal(id);
        assertEq(p.kind, gov.KIND_CALL());
        assertEq(uint8(p.state), uint8(SableGovernor.State.Proposed));
        assertEq(p.proposedAt, block.timestamp);
        assertEq(p.eta, eta);
        assertEq(p.target, address(target));
        assertEq(p.callData, cd);
        assertEq(gov.proposalSelector(id), GovTarget.setValue.selector);
        assertEq(uint8(gov.proposalState(id)), uint8(SableGovernor.State.Proposed));
        assertEq(_propose(8), 2);
    }

    function test_propose_bridgeUnpauseDelay() public {
        vm.prank(multisig);
        uint256 id = gov.propose(address(target), abi.encodeCall(GovTarget.unpause, ()));
        assertEq(gov.getProposal(id).eta, block.timestamp + BRIDGE);
    }

    function test_propose_reverts() public {
        vm.expectRevert(SableGovernor.NotMultisig.selector);
        vm.prank(anyone);
        gov.propose(address(target), abi.encodeCall(GovTarget.setValue, (1)));

        vm.startPrank(multisig);
        vm.expectRevert(SableGovernor.CallDataTooShort.selector);
        gov.propose(address(target), hex"aabbcc");
        vm.expectRevert(
            abi.encodeWithSelector(SableGovernor.NotAllowed.selector, address(target), GovTarget.notAllowed.selector)
        );
        gov.propose(address(target), abi.encodeCall(GovTarget.notAllowed, ()));
        // allowed selector on a different target is not allowed
        vm.expectRevert(
            abi.encodeWithSelector(SableGovernor.NotAllowed.selector, address(target2), GovTarget.setValue.selector)
        );
        gov.propose(address(target2), abi.encodeCall(GovTarget.setValue, (1)));
        vm.expectRevert(abi.encodeWithSelector(SableGovernor.NotAllowed.selector, vault, bytes4(0xdeadbeef)));
        gov.propose(vault, hex"deadbeef");
        vm.stopPrank();
    }

    function test_delayFor_revertsUnknown() public {
        vm.expectRevert(abi.encodeWithSelector(SableGovernor.NotAllowed.selector, vault, bytes4(0)));
        gov.delayFor(vault, bytes4(0));
    }

    // ------------------------------------------------------------------ queue
    function test_queue_happy() public {
        uint256 id = _propose(5);
        bytes32 d = gov.govDigest(id);
        bytes memory sig = _sign(d, ROOT, 3);
        vm.expectEmit(true, true, true, true);
        emit KeyUsed(ROOT, 3, 1);
        vm.expectEmit(true, true, true, true);
        emit Queued(id, ROOT, 3, uint64(block.timestamp) + STD);
        vm.prank(anyone);
        gov.queue(id, 3, sig);
        assertEq(uint8(gov.proposalState(id)), uint8(SableGovernor.State.Queued));
        assertEq(gov.getProposal(id).approvedByRoot, ROOT);
        assertTrue(gov.isUsed(ROOT, 3));
        assertFalse(gov.isUsed(ROOT, 4));
        assertEq(gov.usedCount(ROOT), 1);
        assertEq(gov.usedBitmap(ROOT, 0), 1 << 3);
    }

    function test_queue_digestMatchesSpecEncoding() public {
        uint256 id = _propose(5);
        SableGovernor.Proposal memory p = gov.getProposal(id);
        bytes32 expect = keccak256(
            abi.encode(
                keccak256("sablehood/v1/governor"),
                block.chainid,
                address(gov),
                id,
                p.target,
                keccak256(p.callData),
                uint256(p.eta)
            )
        );
        assertEq(gov.govDigest(id), expect);
        assertEq(gov.computeGovDigest(id, p.target, p.callData, p.eta), expect);
    }

    function test_queue_leafRangeAndReuse() public {
        uint256 id = _propose(5);
        bytes memory sig = _sign(gov.govDigest(id), ROOT, 1024);
        vm.expectRevert(abi.encodeWithSelector(SableGovernor.LeafOutOfRange.selector, uint32(1024)));
        gov.queue(id, 1024, sig);
        vm.expectRevert(abi.encodeWithSelector(SableGovernor.LeafOutOfRange.selector, type(uint32).max));
        gov.queue(id, type(uint32).max, sig);
        assertFalse(gov.isUsed(ROOT, 1024));

        // leaf 1023 (last) works
        _queue(id, 1023);
        assertTrue(gov.isUsed(ROOT, 1023));
        assertEq(gov.usedBitmap(ROOT, 3), uint256(1) << 255);

        // reuse of a leaf on another proposal is refused even with a "valid" signature for that digest
        uint256 id2 = _propose(6);
        bytes memory sig2 = _sign(gov.govDigest(id2), ROOT, 1023);
        vm.expectRevert(abi.encodeWithSelector(SableGovernor.KeyAlreadyUsed.selector, ROOT, uint32(1023)));
        gov.queue(id2, 1023, sig2);
    }

    function test_queue_badSignatureDoesNotBurnLeaf() public {
        uint256 id = _propose(5);
        bytes memory sig = new bytes(2500);
        vm.expectRevert(SableGovernor.BadSignature.selector);
        gov.queue(id, 9, sig);
        assertFalse(gov.isUsed(ROOT, 9));
        _queue(id, 9);
    }

    function test_queue_signatureForOtherLeafOrRootRejected() public {
        uint256 id = _propose(5);
        bytes32 d = gov.govDigest(id);
        bytes memory sig = _sign(d, ROOT, 1);
        vm.expectRevert(SableGovernor.BadSignature.selector);
        gov.queue(id, 2, sig);
        bytes memory sigOther = _sign(d, ROOT2, 2);
        vm.expectRevert(SableGovernor.BadSignature.selector);
        gov.queue(id, 2, sigOther);
    }

    /// Digest binding: a guardian signature over any other (id, target, calldata, eta, chain, governor) fails.
    function test_queue_digestBinding() public {
        uint256 id = _propose(5);
        SableGovernor.Proposal memory p = gov.getProposal(id);
        bytes32 good = gov.govDigest(id);
        bytes32[6] memory bad = [
            gov.computeGovDigest(id, p.target, p.callData, p.eta + 1),
            gov.computeGovDigest(id, p.target, p.callData, p.eta - 1),
            gov.computeGovDigest(id, address(target2), p.callData, p.eta),
            gov.computeGovDigest(id, p.target, abi.encodeCall(GovTarget.setValue, (6)), p.eta),
            gov.computeGovDigest(id + 1, p.target, p.callData, p.eta),
            keccak256(
                abi.encode(gov.GOV_TAG(), block.chainid + 1, address(gov), id, p.target, keccak256(p.callData), p.eta)
            )
        ];
        for (uint32 i = 0; i < bad.length; ++i) {
            assertTrue(bad[i] != good);
            bytes memory sig = _sign(bad[i], ROOT, i);
            vm.expectRevert(SableGovernor.BadSignature.selector);
            gov.queue(id, i, sig);
        }
        // Different governor address -> different digest
        SableGovernor g2 = new SableGovernor(multisig, ver, ROOT, vault, STD, BRIDGE, new SableGovernor.AllowEntry[](0));
        assertTrue(g2.computeGovDigest(id, p.target, p.callData, p.eta) != good);
        // Different chain id -> different digest
        vm.chainId(block.chainid + 7);
        assertTrue(gov.govDigest(id) != good);
    }

    function test_queue_reverts_stateAndWindow() public {
        vm.expectRevert(abi.encodeWithSelector(SableGovernor.UnknownProposal.selector, 1));
        gov.queue(1, 0, "");

        uint256 id = _propose(5);
        uint64 eta = gov.getProposal(id).eta;
        bytes memory sig = _sign(gov.govDigest(id), ROOT, 0);
        vm.warp(eta);
        vm.expectRevert(abi.encodeWithSelector(SableGovernor.ApprovalWindowClosed.selector, id, eta));
        gov.queue(id, 0, sig);
        vm.warp(eta - 1);
        gov.queue(id, 0, sig);

        bytes memory sig1 = _sign(gov.govDigest(id), ROOT, 1);
        vm.expectRevert(abi.encodeWithSelector(SableGovernor.WrongState.selector, id, SableGovernor.State.Queued));
        gov.queue(id, 1, sig1);

        vm.prank(multisig);
        uint256 rid = gov.proposeGuardianRotation(ROOT2);
        vm.expectRevert(abi.encodeWithSelector(SableGovernor.WrongKind.selector, rid, 2));
        gov.queue(rid, 1, sig1);
    }

    // ------------------------------------------------------------------ execute
    function test_execute_timelockBoundary() public {
        uint256 id = _propose(42);
        _queue(id, 0);
        uint64 eta = gov.getProposal(id).eta;
        vm.warp(eta - 1);
        vm.expectRevert(abi.encodeWithSelector(SableGovernor.TimelockNotPassed.selector, id, eta));
        gov.execute(id);
        vm.warp(eta);
        vm.expectEmit(true, true, true, true);
        emit Executed(id, address(target), GovTarget.setValue.selector, abi.encode(uint256(84)));
        vm.prank(anyone);
        bytes memory ret = gov.execute(id);
        assertEq(abi.decode(ret, (uint256)), 84);
        assertEq(target.value(), 42);
        assertEq(uint8(gov.proposalState(id)), uint8(SableGovernor.State.Executed));

        vm.expectRevert(abi.encodeWithSelector(SableGovernor.WrongState.selector, id, SableGovernor.State.Executed));
        gov.execute(id);
    }

    function test_execute_bridgeUnpauseAfter24h() public {
        vm.prank(multisig);
        uint256 id = gov.propose(address(target), abi.encodeCall(GovTarget.unpause, ()));
        _queue(id, 0);
        vm.warp(block.timestamp + BRIDGE - 1);
        vm.expectRevert();
        gov.execute(id);
        vm.warp(block.timestamp + 1);
        gov.execute(id);
        assertFalse(target.paused());
    }

    function test_execute_reverts() public {
        vm.expectRevert(abi.encodeWithSelector(SableGovernor.UnknownProposal.selector, 99));
        gov.execute(99);
        uint256 id = _propose(1);
        vm.warp(block.timestamp + STD);
        vm.expectRevert(abi.encodeWithSelector(SableGovernor.WrongState.selector, id, SableGovernor.State.Proposed));
        gov.execute(id);

        vm.prank(multisig);
        uint256 rid = gov.proposeGuardianRotation(ROOT2);
        vm.expectRevert(abi.encodeWithSelector(SableGovernor.WrongKind.selector, rid, 2));
        gov.execute(rid);
    }

    function test_execute_targetRevertBubbles() public {
        vm.prank(multisig);
        uint256 id = gov.propose(address(target), abi.encodeCall(GovTarget.fail, ()));
        _queue(id, 0);
        vm.warp(block.timestamp + STD);
        vm.expectRevert(
            abi.encodeWithSelector(
                SableGovernor.ExecutionFailed.selector, id, abi.encodeWithSelector(GovTarget.Boom.selector)
            )
        );
        gov.execute(id);
        assertEq(uint8(gov.proposalState(id)), uint8(SableGovernor.State.Queued));
    }

    function test_execute_targetWithoutCode() public {
        address eoa = makeAddr("eoa-target");
        SableGovernor.AllowEntry[] memory e = new SableGovernor.AllowEntry[](1);
        e[0] = SableGovernor.AllowEntry(eoa, bytes4(0x11223344), 0);
        SableGovernor g = new SableGovernor(multisig, ver, ROOT, vault, STD, BRIDGE, e);
        vm.prank(multisig);
        uint256 id = g.propose(eoa, hex"11223344");
        g.queue(id, 0, _sign(g.govDigest(id), ROOT, 0));
        vm.warp(block.timestamp + STD);
        vm.expectRevert(abi.encodeWithSelector(SableGovernor.TargetHasNoCode.selector, eoa));
        g.execute(id);
    }

    function test_execute_reentrancyBlocked() public {
        uint256 inner = _propose(1);
        _queue(inner, 0);
        target.setReentry(abi.encodeCall(SableGovernor.execute, (inner)));
        vm.prank(multisig);
        uint256 outer = gov.propose(address(target), abi.encodeCall(GovTarget.reenter, ()));
        _queue(outer, 1);
        vm.warp(block.timestamp + STD);
        vm.expectRevert(); // ExecutionFailed wrapping ReentrancyGuardReentrantCall
        gov.execute(outer);
        gov.execute(inner);
        assertEq(target.value(), 1);
    }

    function test_setDelays_viaProposal() public {
        vm.expectRevert(SableGovernor.NotSelf.selector);
        gov.setDelays(72 hours, 12 hours);

        vm.prank(multisig);
        uint256 id = gov.propose(address(gov), abi.encodeCall(SableGovernor.setDelays, (72 hours, 12 hours)));
        assertEq(gov.getProposal(id).eta, block.timestamp + STD);
        _queue(id, 0);
        vm.warp(block.timestamp + STD);
        vm.expectEmit(true, true, true, true);
        emit DelaysSet(72 hours, 12 hours);
        gov.execute(id);
        assertEq(gov.standardDelay(), 72 hours);
        assertEq(gov.bridgeUnpauseDelay(), 12 hours);
        uint256 id2 = _propose(3);
        assertEq(gov.getProposal(id2).eta, block.timestamp + 72 hours);
    }

    function test_setDelays_outOfBoundsFailsExecution() public {
        vm.prank(multisig);
        uint256 id = gov.propose(address(gov), abi.encodeCall(SableGovernor.setDelays, (1 hours, 12 hours)));
        _queue(id, 0);
        vm.warp(block.timestamp + STD);
        vm.expectRevert(
            abi.encodeWithSelector(
                SableGovernor.ExecutionFailed.selector,
                id,
                abi.encodeWithSelector(SableGovernor.DelayOutOfBounds.selector, 1 hours, 24 hours, 30 days)
            )
        );
        gov.execute(id);
    }

    // ------------------------------------------------------------------ cancel
    function test_cancel_multisig() public {
        uint256 a = _propose(1);
        uint256 b = _propose(2);
        _queue(b, 0);
        vm.expectRevert(SableGovernor.NotMultisig.selector);
        gov.cancel(a);
        vm.expectEmit(true, true, true, true);
        emit Cancelled(a, multisig, 0, false);
        vm.prank(multisig);
        gov.cancel(a);
        vm.prank(multisig);
        gov.cancel(b);
        assertEq(uint8(gov.proposalState(a)), uint8(SableGovernor.State.Cancelled));
        assertEq(uint8(gov.proposalState(b)), uint8(SableGovernor.State.Cancelled));

        vm.warp(block.timestamp + STD);
        vm.expectRevert(abi.encodeWithSelector(SableGovernor.WrongState.selector, b, SableGovernor.State.Cancelled));
        gov.execute(b);
        vm.prank(multisig);
        vm.expectRevert(abi.encodeWithSelector(SableGovernor.WrongState.selector, b, SableGovernor.State.Cancelled));
        gov.cancel(b);
        vm.prank(multisig);
        vm.expectRevert(abi.encodeWithSelector(SableGovernor.UnknownProposal.selector, 77));
        gov.cancel(77);
        // cancelled proposal cannot be queued
        bytes memory sig = _sign(gov.govDigest(a), ROOT, 5);
        vm.warp(block.timestamp - STD);
        vm.expectRevert(abi.encodeWithSelector(SableGovernor.WrongState.selector, a, SableGovernor.State.Cancelled));
        gov.queue(a, 5, sig);
    }

    function test_cancel_afterExecuteReverts() public {
        uint256 id = _propose(1);
        _queue(id, 0);
        vm.warp(block.timestamp + STD);
        gov.execute(id);
        vm.prank(multisig);
        vm.expectRevert(abi.encodeWithSelector(SableGovernor.WrongState.selector, id, SableGovernor.State.Executed));
        gov.cancel(id);
    }

    function test_guardianCancel() public {
        uint256 id = _propose(1);
        _queue(id, 0);
        bytes32 cd = gov.govCancelDigest(id);
        assertEq(
            cd, keccak256(abi.encode(keccak256("sablehood/v1/governor-cancel"), block.chainid, address(gov), id, ROOT))
        );
        // a queue-digest signature does not work as a cancel signature
        bytes memory wrong = _sign(gov.govDigest(id), ROOT, 1);
        vm.expectRevert(SableGovernor.BadSignature.selector);
        gov.guardianCancel(id, 1, wrong);
        // a used leaf cannot cancel
        bytes memory reuse = _sign(cd, ROOT, 0);
        vm.expectRevert(abi.encodeWithSelector(SableGovernor.KeyAlreadyUsed.selector, ROOT, uint32(0)));
        gov.guardianCancel(id, 0, reuse);
        vm.expectRevert(abi.encodeWithSelector(SableGovernor.LeafOutOfRange.selector, uint32(1024)));
        gov.guardianCancel(id, 1024, reuse);

        bytes memory sig = _sign(cd, ROOT, 1);
        vm.expectEmit(true, true, true, true);
        emit KeyUsed(ROOT, 1, 4);
        vm.expectEmit(true, true, true, true);
        emit Cancelled(id, anyone, 1, true);
        vm.prank(anyone);
        gov.guardianCancel(id, 1, sig);
        assertEq(uint8(gov.proposalState(id)), uint8(SableGovernor.State.Cancelled));

        bytes memory sig2 = _sign(cd, ROOT, 2);
        vm.expectRevert(abi.encodeWithSelector(SableGovernor.WrongState.selector, id, SableGovernor.State.Cancelled));
        gov.guardianCancel(id, 2, sig2);
    }

    function test_guardianCancel_proposedOnly() public {
        uint256 id = _propose(1);
        gov.guardianCancel(id, 7, _sign(gov.govCancelDigest(id), ROOT, 7));
        assertEq(uint8(gov.proposalState(id)), uint8(SableGovernor.State.Cancelled));
        vm.expectRevert(abi.encodeWithSelector(SableGovernor.UnknownProposal.selector, 5));
        gov.guardianCancel(5, 8, "");
    }

    // ------------------------------------------------------------------ rotation
    function _rotate(bytes32 newRoot, uint32 oldLeaf, uint32 newLeaf) internal returns (uint256 id) {
        vm.prank(multisig);
        id = gov.proposeGuardianRotation(newRoot);
        bytes32 d = gov.govRotateDigest(id);
        gov.queueGuardianRotation(
            id, oldLeaf, _sign(d, gov.guardianRoot(), oldLeaf), newLeaf, _sign(d, newRoot, newLeaf)
        );
    }

    function test_rotation_fullFlow() public {
        uint64 eta = uint64(block.timestamp) + STD;
        vm.expectEmit(true, true, true, true);
        emit GuardianRotationProposed(1, ROOT, ROOT2, eta);
        vm.prank(multisig);
        uint256 id = gov.proposeGuardianRotation(ROOT2);
        SableGovernor.Proposal memory p = gov.getProposal(id);
        assertEq(p.kind, 2);
        assertEq(p.newGuardianRoot, ROOT2);
        assertEq(p.target, address(gov));
        assertEq(gov.proposalSelector(id), bytes4(0));

        bytes32 d = gov.govRotateDigest(id);
        assertEq(
            d,
            keccak256(
                abi.encode(
                    keccak256("sablehood/v1/governor-rotate"),
                    block.chainid,
                    address(gov),
                    id,
                    ROOT,
                    ROOT2,
                    uint256(eta)
                )
            )
        );
        assertEq(gov.computeGovRotateDigest(id, ROOT, ROOT2, eta), d);
        bytes memory oldSig = _sign(d, ROOT, 10);
        bytes memory newSig = _sign(d, ROOT2, 0);

        vm.expectEmit(true, true, true, true);
        emit KeyUsed(ROOT, 10, 2);
        vm.expectEmit(true, true, true, true);
        emit KeyUsed(ROOT2, 0, 3);
        vm.expectEmit(true, true, true, true);
        emit Queued(id, ROOT, 10, eta);
        gov.queueGuardianRotation(id, 10, oldSig, 0, newSig);
        assertTrue(gov.isUsed(ROOT, 10));
        assertTrue(gov.isUsed(ROOT2, 0));

        vm.warp(eta - 1);
        vm.expectRevert(abi.encodeWithSelector(SableGovernor.TimelockNotPassed.selector, id, eta));
        gov.executeGuardianRotation(id);
        vm.warp(eta);
        vm.expectEmit(true, true, true, true);
        emit RootRetired(ROOT);
        vm.expectEmit(true, true, true, true);
        emit GuardianRotated(ROOT, ROOT2, id);
        gov.executeGuardianRotation(id);
        assertEq(gov.guardianRoot(), ROOT2);
        assertTrue(gov.rootRetired(ROOT));
        vm.expectRevert(abi.encodeWithSelector(SableGovernor.WrongState.selector, id, SableGovernor.State.Executed));
        gov.executeGuardianRotation(id);

        // New guardian now approves; old guardian no longer can.
        uint256 pid = _propose(9);
        bytes memory oldApprove = _sign(gov.govDigest(pid), ROOT, 11);
        vm.expectRevert(SableGovernor.BadSignature.selector);
        gov.queue(pid, 11, oldApprove);
        // leaf 0 of the new tree is already burnt by the rotation
        bytes memory reuse = _sign(gov.govDigest(pid), ROOT2, 0);
        vm.expectRevert(abi.encodeWithSelector(SableGovernor.KeyAlreadyUsed.selector, ROOT2, uint32(0)));
        gov.queue(pid, 0, reuse);
        _queue(pid, 1);

        // Retired root can never come back.
        vm.prank(multisig);
        vm.expectRevert(abi.encodeWithSelector(SableGovernor.RootUnavailable.selector, ROOT));
        gov.proposeGuardianRotation(ROOT);
    }

    function test_rotation_reverts() public {
        vm.expectRevert(SableGovernor.NotMultisig.selector);
        gov.proposeGuardianRotation(ROOT2);
        vm.startPrank(multisig);
        vm.expectRevert(SableGovernor.ZeroRoot.selector);
        gov.proposeGuardianRotation(bytes32(0));
        vm.expectRevert(abi.encodeWithSelector(SableGovernor.RootUnavailable.selector, ROOT));
        gov.proposeGuardianRotation(ROOT);
        uint256 id = gov.proposeGuardianRotation(ROOT2);
        vm.stopPrank();

        bytes32 d = gov.govRotateDigest(id);
        bytes memory oldSig = _sign(d, ROOT, 0);
        bytes memory newSig = _sign(d, ROOT2, 0);
        // new tree did not sign at leaf 2
        vm.expectRevert(SableGovernor.BadSignature.selector);
        gov.queueGuardianRotation(id, 0, oldSig, 2, oldSig);
        // old tree did not sign at leaf 3
        vm.expectRevert(SableGovernor.BadSignature.selector);
        gov.queueGuardianRotation(id, 3, oldSig, 0, newSig);
        // only old signed
        vm.expectRevert(SableGovernor.BadSignature.selector);
        gov.queueGuardianRotation(id, 0, oldSig, 1, newSig);
        assertFalse(gov.isUsed(ROOT, 0)); // whole tx reverted
        vm.expectRevert(abi.encodeWithSelector(SableGovernor.LeafOutOfRange.selector, uint32(1024)));
        gov.queueGuardianRotation(id, 0, oldSig, 1024, newSig);

        // a call-proposal approval signature cannot queue a rotation and vice versa
        uint256 pid = _propose(1);
        vm.expectRevert(abi.encodeWithSelector(SableGovernor.WrongKind.selector, pid, 1));
        gov.queueGuardianRotation(pid, 0, oldSig, 0, newSig);
        vm.expectRevert(abi.encodeWithSelector(SableGovernor.WrongKind.selector, pid, 1));
        gov.executeGuardianRotation(pid);

        vm.expectRevert(abi.encodeWithSelector(SableGovernor.WrongState.selector, id, SableGovernor.State.Proposed));
        gov.executeGuardianRotation(id);

        vm.warp(gov.getProposal(id).eta);
        vm.expectRevert(
            abi.encodeWithSelector(SableGovernor.ApprovalWindowClosed.selector, id, gov.getProposal(id).eta)
        );
        gov.queueGuardianRotation(id, 0, oldSig, 0, newSig);
    }

    function test_rotation_staleAfterOtherRotation() public {
        uint256 a = _rotate(ROOT2, 0, 0);
        uint256 b = _rotate(ROOT3, 1, 0);
        vm.warp(block.timestamp + STD);
        gov.executeGuardianRotation(a);
        vm.expectRevert(abi.encodeWithSelector(SableGovernor.StaleRotation.selector, ROOT, ROOT2));
        gov.executeGuardianRotation(b);
    }

    function test_rotation_newRootTakenBeforeQueueOrExecute() public {
        // Two rotations to the same new root: after the first executes, the second cannot queue/execute.
        vm.prank(multisig);
        uint256 a = gov.proposeGuardianRotation(ROOT2);
        vm.prank(multisig);
        uint256 b = gov.proposeGuardianRotation(ROOT2);
        bytes32 da = gov.govRotateDigest(a);
        gov.queueGuardianRotation(a, 0, _sign(da, ROOT, 0), 0, _sign(da, ROOT2, 0));
        bytes32 db = gov.govRotateDigest(b);
        gov.queueGuardianRotation(b, 1, _sign(db, ROOT, 1), 1, _sign(db, ROOT2, 1));
        vm.warp(block.timestamp + STD);
        gov.executeGuardianRotation(a);
        vm.expectRevert(abi.encodeWithSelector(SableGovernor.StaleRotation.selector, ROOT, ROOT2));
        gov.executeGuardianRotation(b);

        vm.prank(multisig);
        uint256 c = gov.proposeGuardianRotation(ROOT3);
        vm.prank(multisig);
        uint256 e = gov.proposeGuardianRotation(ROOT3);
        bytes32 dc = gov.govRotateDigest(c);
        gov.queueGuardianRotation(c, 2, _sign(dc, ROOT2, 2), 0, _sign(dc, ROOT3, 0));
        vm.warp(block.timestamp + STD);
        gov.executeGuardianRotation(c);
        bytes32 de = gov.govRotateDigest(e);
        vm.warp(block.timestamp - 1);
        bytes memory s1 = _sign(de, ROOT3, 3);
        bytes memory s2 = _sign(de, ROOT3, 4);
        vm.expectRevert(abi.encodeWithSelector(SableGovernor.RootUnavailable.selector, ROOT3));
        gov.queueGuardianRotation(e, 3, s1, 4, s2);
    }

    function test_rotation_cancel() public {
        vm.prank(multisig);
        uint256 id = gov.proposeGuardianRotation(ROOT2);
        gov.guardianCancel(id, 0, _sign(gov.govCancelDigest(id), ROOT, 0));
        bytes32 d = gov.govRotateDigest(id);
        bytes memory o = _sign(d, ROOT, 1);
        bytes memory n = _sign(d, ROOT2, 1);
        vm.expectRevert(abi.encodeWithSelector(SableGovernor.WrongState.selector, id, SableGovernor.State.Cancelled));
        gov.queueGuardianRotation(id, 1, o, 1, n);
    }

    // ------------------------------------------------------------------ views
    function test_pendingProposalIds() public {
        uint256 a = _propose(1);
        uint256 b = _propose(2);
        uint256 c = _propose(3);
        _queue(b, 0);
        vm.prank(multisig);
        gov.cancel(a);
        uint256[] memory ids = gov.pendingProposalIds(0, 100);
        assertEq(ids.length, 2);
        assertEq(ids[0], b);
        assertEq(ids[1], c);
        ids = gov.pendingProposalIds(3, 1);
        assertEq(ids.length, 1);
        assertEq(ids[0], c);
        ids = gov.pendingProposalIds(4, 10);
        assertEq(ids.length, 0);
        ids = gov.pendingProposalIds(1, 0);
        assertEq(ids.length, 0);
        vm.warp(block.timestamp + STD);
        gov.execute(b);
        ids = gov.pendingProposalIds(1, 10);
        assertEq(ids.length, 1);
    }

    function test_views_unknownAndRange() public view {
        assertEq(gov.proposalSelector(123), bytes4(0));
        assertFalse(gov.isUsed(ROOT, 5000));
        assertEq(gov.usedCount(ROOT), 0);
    }

    // ------------------------------------------------------------------ fuzz
    function testFuzz_leafBitmap(uint32 leaf) public {
        uint256 id = _propose(1);
        bytes memory sig = _sign(gov.govDigest(id), ROOT, leaf);
        if (leaf >= 1024) {
            vm.expectRevert(abi.encodeWithSelector(SableGovernor.LeafOutOfRange.selector, leaf));
            gov.queue(id, leaf, sig);
            return;
        }
        gov.queue(id, leaf, sig);
        assertTrue(gov.isUsed(ROOT, leaf));
        assertEq(gov.usedCount(ROOT), 1);
        assertEq(gov.usedBitmap(ROOT, leaf / 256), uint256(1) << (leaf % 256));
    }

    function testFuzz_digestBinding(uint256 v, uint64 etaShift, address otherTarget) public {
        uint256 id = _propose(v);
        SableGovernor.Proposal memory p = gov.getProposal(id);
        vm.assume(etaShift != 0);
        vm.assume(otherTarget != p.target);
        bytes32 good = gov.govDigest(id);
        assertTrue(gov.computeGovDigest(id, p.target, p.callData, p.eta ^ etaShift) != good);
        assertTrue(gov.computeGovDigest(id, otherTarget, p.callData, p.eta) != good);
        assertTrue(gov.computeGovDigest(id, p.target, abi.encodePacked(p.callData, uint8(0)), p.eta) != good);
    }
}
