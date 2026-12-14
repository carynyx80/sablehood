// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {PqTestBase} from "../core/utils/PqTestBase.sol";
import {SableGovernor} from "../../src/gov/SableGovernor.sol";
import {SableMultisig} from "../../src/gov/SableMultisig.sol";
import {WotsVerifier} from "../../src/core/WotsVerifier.sol";
import {GovTarget} from "./utils/GovTarget.sol";

/// End-to-end governor run with the REAL WotsVerifier and real guardian WOTS+ signatures from the TS signer
/// (vm.ffi), and a real 2-of-3 SableMultisig (ECDSA): propose (multisig) -> queue (guardian one-time signature)
/// -> timelock -> execute; plus guardian cancel and guardian rotation. Run with FOUNDRY_PROFILE=ffi.
contract GovernorWotsE2ETest is PqTestBase {
    bytes32 constant GUARDIAN_MASTER = keccak256("sablehood test guardian master");
    uint64 constant STD = 48 hours;
    uint64 constant BRIDGE = 24 hours;

    WotsVerifier verifier;
    SableMultisig ms;
    SableGovernor gov;
    GovTarget target;
    uint256[3] keys = [uint256(0xA1), uint256(0xB2), uint256(0xC3)];
    address[] owners;
    bytes32 guardianRoot;

    function setUp() public {
        _requireFfi();
        vm.warp(1_760_000_000);
        verifier = new WotsVerifier();
        for (uint256 i; i < 3; ++i) {
            owners.push(vm.addr(keys[i]));
        }
        for (uint256 i; i < 3; ++i) {
            for (uint256 j = i + 1; j < 3; ++j) {
                if (owners[j] < owners[i]) {
                    (owners[i], owners[j]) = (owners[j], owners[i]);
                    (keys[i], keys[j]) = (keys[j], keys[i]);
                }
            }
        }
        ms = new SableMultisig(owners, 2);
        // the guardian tree is bound to the governor's (predicted) address through ctx
        address predicted = vm.computeCreateAddress(address(this), vm.getNonce(address(this)) + 1);
        target = new GovTarget(predicted);
        guardianRoot = _treeRoot(GUARDIAN_MASTER, predicted, 0);
        SableGovernor.AllowEntry[] memory e = new SableGovernor.AllowEntry[](2);
        e[0] = SableGovernor.AllowEntry(address(target), GovTarget.setValue.selector, 0);
        e[1] = SableGovernor.AllowEntry(address(target), GovTarget.unpause.selector, 1);
        gov = new SableGovernor(address(ms), verifier, guardianRoot, address(0), STD, BRIDGE, e);
        assertEq(address(gov), predicted);
    }

    /// Multisig call with two ascending ECDSA signatures.
    function _ms(address to, bytes memory data) internal returns (bytes memory) {
        uint256 deadline = block.timestamp + 1 hours;
        bytes32 d = ms.executeDigest(to, 0, data, ms.nonce(), deadline);
        bytes memory sigs;
        for (uint256 i; i < 2; ++i) {
            (uint8 v, bytes32 r, bytes32 s) = vm.sign(keys[i], d);
            sigs = bytes.concat(sigs, abi.encodePacked(r, s, v));
        }
        return ms.execute(to, 0, data, deadline, sigs);
    }

    function _propose(bytes memory call) internal returns (uint256 id) {
        id = abi.decode(_ms(address(gov), abi.encodeCall(SableGovernor.propose, (address(target), call))), (uint256));
    }

    function _guardianSig(uint32 epoch, uint32 leaf, bytes32 d) internal returns (bytes memory sig) {
        (, sig) = _wots(GUARDIAN_MASTER, address(gov), epoch, leaf, d);
    }

    function test_e2e_propose_queue_execute() public {
        uint256 id = _propose(abi.encodeCall(GovTarget.setValue, (42)));
        SableGovernor.Proposal memory p = gov.getProposal(id);
        assertEq(p.eta, block.timestamp + STD);

        // a signature over another digest, or at another leaf, is refused by the real verifier
        bytes memory wrong = _guardianSig(0, 0, keccak256("not the proposal"));
        vm.expectRevert(SableGovernor.BadSignature.selector);
        gov.queue(id, 0, wrong);

        bytes memory sig = _guardianSig(0, 0, gov.govDigest(id));
        vm.expectRevert(SableGovernor.BadSignature.selector);
        gov.queue(id, 1, sig);

        vm.prank(makeAddr("relay")); // anyone may submit the guardian signature
        gov.queue(id, 0, sig);
        assertEq(uint8(gov.proposalState(id)), uint8(SableGovernor.State.Queued));
        assertTrue(gov.isUsed(guardianRoot, 0));
        assertEq(gov.usedCount(guardianRoot), 1);

        vm.warp(p.eta - 1);
        vm.expectRevert(abi.encodeWithSelector(SableGovernor.TimelockNotPassed.selector, id, p.eta));
        gov.execute(id);
        vm.warp(p.eta);
        gov.execute(id);
        assertEq(target.value(), 42);
        assertEq(uint8(gov.proposalState(id)), uint8(SableGovernor.State.Executed));

        // the used leaf can never approve anything again
        uint256 id2 = _propose(abi.encodeCall(GovTarget.setValue, (7)));
        bytes memory again = _guardianSig(0, 0, gov.govDigest(id2));
        vm.expectRevert(abi.encodeWithSelector(SableGovernor.KeyAlreadyUsed.selector, guardianRoot, uint32(0)));
        gov.queue(id2, 0, again);
    }

    function test_e2e_bridgeClass_shorterDelay() public {
        uint256 id = _propose(abi.encodeCall(GovTarget.unpause, ()));
        uint64 eta = gov.getProposal(id).eta;
        assertEq(eta, block.timestamp + BRIDGE);
        gov.queue(id, 5, _guardianSig(0, 5, gov.govDigest(id)));
        vm.warp(eta);
        gov.execute(id);
        assertFalse(target.paused());
    }

    function test_e2e_guardianCancel() public {
        uint256 id = _propose(abi.encodeCall(GovTarget.setValue, (9)));
        gov.queue(id, 2, _guardianSig(0, 2, gov.govDigest(id)));
        gov.guardianCancel(id, 3, _guardianSig(0, 3, gov.govCancelDigest(id)));
        assertEq(uint8(gov.proposalState(id)), uint8(SableGovernor.State.Cancelled));
        vm.warp(block.timestamp + STD);
        vm.expectRevert(abi.encodeWithSelector(SableGovernor.WrongState.selector, id, SableGovernor.State.Cancelled));
        gov.execute(id);
        assertEq(target.value(), 0);
    }

    function test_e2e_guardianRotation() public {
        bytes32 newRoot = _treeRoot(GUARDIAN_MASTER, address(gov), 1);
        uint256 id =
            abi.decode(_ms(address(gov), abi.encodeCall(SableGovernor.proposeGuardianRotation, (newRoot))), (uint256));
        bytes32 d = gov.govRotateDigest(id);
        gov.queueGuardianRotation(id, 10, _guardianSig(0, 10, d), 0, _guardianSig(1, 0, d));
        vm.warp(gov.getProposal(id).eta);
        gov.executeGuardianRotation(id);
        assertEq(gov.guardianRoot(), newRoot);
        assertTrue(gov.rootRetired(guardianRoot));

        // the new guardian tree approves; the old one no longer can
        uint256 id2 = _propose(abi.encodeCall(GovTarget.setValue, (5)));
        bytes32 gd = gov.govDigest(id2);
        vm.expectRevert(SableGovernor.BadSignature.selector);
        gov.queue(id2, 11, _guardianSig(0, 11, gd));
        gov.queue(id2, 1, _guardianSig(1, 1, gd));
        vm.warp(gov.getProposal(id2).eta);
        gov.execute(id2);
        assertEq(target.value(), 5);
    }
}
