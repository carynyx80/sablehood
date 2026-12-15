// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {SableMultisig} from "../../src/gov/SableMultisig.sol";
import {SableGovernor} from "../../src/gov/SableGovernor.sol";
import {WotsVerifierStub} from "./utils/WotsVerifierStub.sol";
import {GovTarget} from "./utils/GovTarget.sol";

contract Sink {
    uint256 public x;

    function set(uint256 v) external payable {
        x = v;
    }

    function boom() external pure {
        revert("sink boom");
    }
}

contract SableMultisigTest is Test {
    uint256 constant N = 3;
    uint256 constant SECP256K1_N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141;

    SableMultisig ms;
    Sink sink;
    address[] owners; // sorted ascending
    uint256[] keys; // matching owners
    uint256 outsiderKey = 0xBEEF;

    event OwnersChanged(address[] owners, uint256 threshold);
    event ExecutionSuccess(uint256 indexed nonce, address indexed target, uint256 value, bytes32 dataHash, bytes ret);
    event Received(address indexed from, uint256 amount);

    function setUp() public {
        uint256[3] memory ks = [uint256(0xA11CE), 0xB0B, 0xC0C0A];
        for (uint256 i = 0; i < N; ++i) {
            keys.push(ks[i]);
            owners.push(vm.addr(ks[i]));
        }
        // sort ascending by address
        for (uint256 i = 0; i < N; ++i) {
            for (uint256 j = i + 1; j < N; ++j) {
                if (owners[j] < owners[i]) {
                    (owners[i], owners[j]) = (owners[j], owners[i]);
                    (keys[i], keys[j]) = (keys[j], keys[i]);
                }
            }
        }
        ms = new SableMultisig(owners, 2);
        sink = new Sink();
    }

    function _sig(uint256 key, bytes32 d) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, d);
        return abi.encodePacked(r, s, v);
    }

    function _digest(address t, uint256 value, bytes memory data, uint256 deadline) internal view returns (bytes32) {
        return ms.executeDigest(t, value, data, ms.nonce(), deadline);
    }

    function _call(uint256 v) internal pure returns (bytes memory) {
        return abi.encodeCall(Sink.set, (v));
    }

    // ------------------------------------------------------------------ constructor
    function test_constructor() public view {
        assertEq(ms.threshold(), 2);
        assertEq(ms.nonce(), 0);
        address[] memory o = ms.getOwners();
        assertEq(o.length, 3);
        for (uint256 i = 0; i < 3; ++i) {
            assertEq(o[i], owners[i]);
            assertTrue(ms.isOwner(owners[i]));
        }
        assertFalse(ms.isOwner(vm.addr(outsiderKey)));
    }

    function test_constructor_reverts() public {
        address[] memory o = new address[](2);
        o[0] = owners[0];
        o[1] = owners[1];
        vm.expectRevert(abi.encodeWithSelector(SableMultisig.InvalidThreshold.selector, 0, 2));
        new SableMultisig(o, 0);
        vm.expectRevert(abi.encodeWithSelector(SableMultisig.InvalidThreshold.selector, 3, 2));
        new SableMultisig(o, 3);
        vm.expectRevert(abi.encodeWithSelector(SableMultisig.InvalidThreshold.selector, 1, 0));
        new SableMultisig(new address[](0), 1);

        address[] memory unsorted = new address[](2);
        unsorted[0] = owners[1];
        unsorted[1] = owners[0];
        vm.expectRevert(SableMultisig.OwnersNotSorted.selector);
        new SableMultisig(unsorted, 1);

        address[] memory dup = new address[](2);
        dup[0] = owners[0];
        dup[1] = owners[0];
        vm.expectRevert(SableMultisig.OwnersNotSorted.selector);
        new SableMultisig(dup, 1);

        address[] memory zero = new address[](1);
        vm.expectRevert(abi.encodeWithSelector(SableMultisig.InvalidOwner.selector, address(0)));
        new SableMultisig(zero, 1);
    }

    function test_domainAndTypehash() public view {
        assertEq(
            ms.EXECUTE_TYPEHASH(),
            keccak256("Execute(address target,uint256 value,bytes data,uint256 nonce,uint256 deadline)")
        );
        bytes32 domain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("SableMultisig"),
                keccak256("1"),
                block.chainid,
                address(ms)
            )
        );
        assertEq(ms.domainSeparator(), domain);
        bytes memory data = _call(1);
        bytes32 structHash = keccak256(abi.encode(ms.EXECUTE_TYPEHASH(), address(sink), 0, keccak256(data), 0, 99));
        assertEq(
            ms.executeDigest(address(sink), 0, data, 0, 99), keccak256(abi.encodePacked("\x19\x01", domain, structHash))
        );
    }

    // ------------------------------------------------------------------ execute
    function test_execute_happy() public {
        bytes memory data = _call(11);
        uint256 dl = block.timestamp + 1;
        bytes32 d = _digest(address(sink), 0, data, dl);
        bytes memory sigs = abi.encodePacked(_sig(keys[0], d), _sig(keys[2], d));
        vm.expectEmit(true, true, true, true);
        emit ExecutionSuccess(0, address(sink), 0, keccak256(data), "");
        ms.execute(address(sink), 0, data, dl, sigs);
        assertEq(sink.x(), 11);
        assertEq(ms.nonce(), 1);
    }

    function test_execute_withValue() public {
        vm.deal(address(this), 5 ether);
        vm.expectEmit(true, true, true, true);
        emit Received(address(this), 5 ether);
        (bool ok,) = address(ms).call{value: 5 ether}("");
        assertTrue(ok);
        bytes memory data = _call(1);
        bytes32 d = _digest(address(sink), 2 ether, data, block.timestamp);
        ms.execute(address(sink), 2 ether, data, block.timestamp, abi.encodePacked(_sig(keys[0], d), _sig(keys[1], d)));
        assertEq(address(sink).balance, 2 ether);
    }

    function test_execute_replayRejected() public {
        bytes memory data = _call(1);
        bytes32 d = _digest(address(sink), 0, data, block.timestamp);
        bytes memory sigs = abi.encodePacked(_sig(keys[0], d), _sig(keys[1], d));
        ms.execute(address(sink), 0, data, block.timestamp, sigs);
        // Same signatures now recover to unrelated addresses (nonce moved on).
        vm.expectRevert();
        ms.execute(address(sink), 0, data, block.timestamp, sigs);
        assertEq(ms.nonce(), 1);
    }

    function test_execute_otherMultisigOrChainRejected() public {
        SableMultisig other = new SableMultisig(owners, 2);
        bytes memory data = _call(1);
        bytes32 d = other.executeDigest(address(sink), 0, data, 0, block.timestamp);
        bytes memory sigs = abi.encodePacked(_sig(keys[0], d), _sig(keys[1], d));
        vm.expectRevert();
        ms.execute(address(sink), 0, data, block.timestamp, sigs);

        bytes32 d2 = _digest(address(sink), 0, data, block.timestamp);
        bytes memory sigs2 = abi.encodePacked(_sig(keys[0], d2), _sig(keys[1], d2));
        vm.chainId(block.chainid + 1);
        vm.expectRevert();
        ms.execute(address(sink), 0, data, block.timestamp, sigs2);
    }

    function test_execute_belowThreshold() public {
        bytes memory data = _call(1);
        bytes32 d = _digest(address(sink), 0, data, block.timestamp);
        vm.expectRevert(abi.encodeWithSelector(SableMultisig.BadSignaturesLength.selector, 65, 130));
        ms.execute(address(sink), 0, data, block.timestamp, _sig(keys[0], d));
        bytes memory three = abi.encodePacked(_sig(keys[0], d), _sig(keys[1], d), _sig(keys[2], d));
        vm.expectRevert(abi.encodeWithSelector(SableMultisig.BadSignaturesLength.selector, 195, 130));
        ms.execute(address(sink), 0, data, block.timestamp, three);
    }

    function test_execute_ordering() public {
        bytes memory data = _call(1);
        bytes32 d = _digest(address(sink), 0, data, block.timestamp);
        vm.expectRevert(abi.encodeWithSelector(SableMultisig.SignersNotAscending.selector, 1));
        ms.execute(address(sink), 0, data, block.timestamp, abi.encodePacked(_sig(keys[1], d), _sig(keys[0], d)));
        vm.expectRevert(abi.encodeWithSelector(SableMultisig.SignersNotAscending.selector, 1));
        ms.execute(address(sink), 0, data, block.timestamp, abi.encodePacked(_sig(keys[1], d), _sig(keys[1], d)));
    }

    function test_execute_nonOwner() public {
        bytes memory data = _call(1);
        bytes32 d = _digest(address(sink), 0, data, block.timestamp);
        vm.expectRevert(abi.encodeWithSelector(SableMultisig.NotOwner.selector, vm.addr(outsiderKey)));
        ms.execute(address(sink), 0, data, block.timestamp, abi.encodePacked(_sig(keys[0], d), _sig(outsiderKey, d)));
    }

    function test_execute_highSRejected() public {
        bytes memory data = _call(1);
        bytes32 d = _digest(address(sink), 0, data, block.timestamp);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(keys[1], d);
        // Malleated twin: (r, n - s, v ^ 1) recovers the same address but has high s.
        bytes32 sHigh = bytes32(SECP256K1_N - uint256(s));
        uint8 vFlip = v == 27 ? 28 : 27;
        assertEq(ecrecover(d, vFlip, r, sHigh), owners[1]);
        bytes memory sigs = abi.encodePacked(_sig(keys[0], d), r, sHigh, vFlip);
        vm.expectRevert(abi.encodeWithSelector(SableMultisig.InvalidSignature.selector, 1));
        ms.execute(address(sink), 0, data, block.timestamp, sigs);
    }

    function test_execute_badV() public {
        bytes memory data = _call(1);
        bytes32 d = _digest(address(sink), 0, data, block.timestamp);
        (, bytes32 r, bytes32 s) = vm.sign(keys[1], d);
        bytes memory sigs = abi.encodePacked(_sig(keys[0], d), r, s, uint8(29));
        vm.expectRevert(abi.encodeWithSelector(SableMultisig.InvalidSignature.selector, 1));
        ms.execute(address(sink), 0, data, block.timestamp, sigs);
        bytes memory zeros = abi.encodePacked(_sig(keys[0], d), new bytes(65));
        vm.expectRevert(abi.encodeWithSelector(SableMultisig.InvalidSignature.selector, 1));
        ms.execute(address(sink), 0, data, block.timestamp, zeros);
    }

    function test_execute_deadline() public {
        bytes memory data = _call(1);
        uint256 dl = block.timestamp + 10;
        bytes32 d = _digest(address(sink), 0, data, dl);
        bytes memory sigs = abi.encodePacked(_sig(keys[0], d), _sig(keys[1], d));
        vm.warp(dl + 1);
        vm.expectRevert(abi.encodeWithSelector(SableMultisig.Expired.selector, dl));
        ms.execute(address(sink), 0, data, dl, sigs);
        vm.warp(dl);
        ms.execute(address(sink), 0, data, dl, sigs);
    }

    function test_execute_tamperedParams() public {
        bytes memory data = _call(1);
        bytes32 d = _digest(address(sink), 0, data, block.timestamp);
        bytes memory sigs = abi.encodePacked(_sig(keys[0], d), _sig(keys[1], d));
        vm.expectRevert();
        ms.execute(address(sink), 0, _call(2), block.timestamp, sigs);
        vm.expectRevert();
        ms.execute(address(sink), 1, data, block.timestamp, sigs);
        vm.expectRevert();
        ms.execute(address(this), 0, data, block.timestamp, sigs);
    }

    function test_execute_callFailureKeepsNonce() public {
        bytes memory data = abi.encodeCall(Sink.boom, ());
        bytes32 d = _digest(address(sink), 0, data, block.timestamp);
        vm.expectRevert(
            abi.encodeWithSelector(
                SableMultisig.CallFailed.selector, abi.encodeWithSignature("Error(string)", "sink boom")
            )
        );
        ms.execute(address(sink), 0, data, block.timestamp, abi.encodePacked(_sig(keys[0], d), _sig(keys[1], d)));
        assertEq(ms.nonce(), 0);
    }

    // ------------------------------------------------------------------ owners
    function test_changeOwners() public {
        vm.expectRevert(SableMultisig.NotSelf.selector);
        ms.changeOwners(owners, 1);

        address[] memory next = new address[](2);
        next[0] = owners[0];
        next[1] = owners[2];
        bytes memory data = abi.encodeCall(SableMultisig.changeOwners, (next, 2));
        bytes32 d = _digest(address(ms), 0, data, block.timestamp);
        vm.expectEmit(true, true, true, true);
        emit OwnersChanged(next, 2);
        ms.execute(address(ms), 0, data, block.timestamp, abi.encodePacked(_sig(keys[0], d), _sig(keys[1], d)));
        assertFalse(ms.isOwner(owners[1]));
        assertTrue(ms.isOwner(owners[0]));
        assertEq(ms.getOwners().length, 2);

        // removed owner can no longer sign
        bytes memory data2 = _call(3);
        bytes32 d2 = _digest(address(sink), 0, data2, block.timestamp);
        vm.expectRevert(abi.encodeWithSelector(SableMultisig.NotOwner.selector, owners[1]));
        ms.execute(address(sink), 0, data2, block.timestamp, abi.encodePacked(_sig(keys[0], d2), _sig(keys[1], d2)));
        ms.execute(address(sink), 0, data2, block.timestamp, abi.encodePacked(_sig(keys[0], d2), _sig(keys[2], d2)));
        assertEq(sink.x(), 3);
    }

    function test_changeOwners_invalidFailsExecution() public {
        bytes memory data = abi.encodeCall(SableMultisig.changeOwners, (owners, 4));
        bytes32 d = _digest(address(ms), 0, data, block.timestamp);
        vm.expectRevert(
            abi.encodeWithSelector(
                SableMultisig.CallFailed.selector, abi.encodeWithSelector(SableMultisig.InvalidThreshold.selector, 4, 3)
            )
        );
        ms.execute(address(ms), 0, data, block.timestamp, abi.encodePacked(_sig(keys[0], d), _sig(keys[1], d)));

        address[] memory selfOwner = new address[](1);
        selfOwner[0] = address(ms);
        data = abi.encodeCall(SableMultisig.changeOwners, (selfOwner, 1));
        d = _digest(address(ms), 0, data, block.timestamp);
        vm.expectRevert(
            abi.encodeWithSelector(
                SableMultisig.CallFailed.selector,
                abi.encodeWithSelector(SableMultisig.InvalidOwner.selector, address(ms))
            )
        );
        ms.execute(address(ms), 0, data, block.timestamp, abi.encodePacked(_sig(keys[0], d), _sig(keys[1], d)));
    }

    // ------------------------------------------------------------------ as governor proposer
    function test_integration_proposesToGovernor() public {
        WotsVerifierStub ver = new WotsVerifierStub();
        address predicted = vm.computeCreateAddress(address(this), vm.getNonce(address(this)) + 1);
        GovTarget t = new GovTarget(predicted);
        SableGovernor.AllowEntry[] memory e = new SableGovernor.AllowEntry[](1);
        e[0] = SableGovernor.AllowEntry(address(t), GovTarget.setValue.selector, 0);
        SableGovernor gov = new SableGovernor(address(ms), ver, keccak256("root"), address(0), 48 hours, 24 hours, e);

        bytes memory data = abi.encodeCall(SableGovernor.propose, (address(t), abi.encodeCall(GovTarget.setValue, (5))));
        bytes32 d = _digest(address(gov), 0, data, block.timestamp);
        ms.execute(address(gov), 0, data, block.timestamp, abi.encodePacked(_sig(keys[1], d), _sig(keys[2], d)));
        assertEq(gov.proposalCount(), 1);
        gov.queue(1, 0, ver.approve(gov.govDigest(1), keccak256("root"), 0));
        vm.warp(block.timestamp + 48 hours);
        gov.execute(1);
        assertEq(t.value(), 5);
    }

    // ------------------------------------------------------------------ fuzz
    function testFuzz_randomSignerRejected(uint256 key) public {
        key = bound(key, 1, SECP256K1_N - 1);
        address a = vm.addr(key);
        vm.assume(!ms.isOwner(a));
        bytes memory data = _call(1);
        bytes32 d = _digest(address(sink), 0, data, block.timestamp);
        bytes memory sigs = a > owners[0]
            ? abi.encodePacked(_sig(keys[0], d), _sig(key, d))
            : abi.encodePacked(_sig(key, d), _sig(keys[0], d));
        vm.expectRevert(abi.encodeWithSelector(SableMultisig.NotOwner.selector, a));
        ms.execute(address(sink), 0, data, block.timestamp, sigs);
    }
}
