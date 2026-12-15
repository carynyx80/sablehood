// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {SableVerifierRouter} from "../../src/core/SableVerifierRouter.sol";
import {EcdsaVerifier} from "../../src/core/EcdsaVerifier.sol";
import {WotsVerifier} from "../../src/core/WotsVerifier.sol";
import {SableKeys} from "../../src/core/SableKeys.sol";

contract RevertingVerifier {
    function verify(bytes32, bytes calldata, bytes calldata) external pure returns (bool) {
        revert("nope");
    }
}

contract ShortReturnVerifier {
    fallback() external {
        assembly {
            mstore(0, 1)
            return(31, 1)
        }
    }
}

contract SableVerifierRouterTest is Test {
    SableVerifierRouter router;
    EcdsaVerifier ecdsa;
    WotsVerifier wots;
    address admin = makeAddr("admin");
    address newAdmin = makeAddr("newAdmin");
    uint256 pk = 0xA11CE;
    address signer;

    event VerifierSet(uint8 indexed scheme, address impl);
    event AdminTransferStarted(address indexed to);
    event AdminTransferred(address indexed from, address indexed to);

    function setUp() public {
        ecdsa = new EcdsaVerifier();
        wots = new WotsVerifier();
        router = new SableVerifierRouter(admin, _schemes(), _impls());
        signer = vm.addr(pk);
    }

    function _schemes() internal pure returns (uint8[] memory s) {
        s = new uint8[](2);
        s[0] = 1;
        s[1] = 2;
    }

    function _impls() internal view returns (address[] memory a) {
        a = new address[](2);
        a[0] = address(ecdsa);
        a[1] = address(wots);
    }

    function test_constructor() public {
        assertEq(router.admin(), admin);
        assertEq(router.pendingAdmin(), address(0));
        assertEq(router.verifiers(1), address(ecdsa));
        assertEq(router.verifiers(2), address(wots));
        assertEq(router.SCHEME_ECDSA(), 1);
        assertEq(router.SCHEME_WOTS(), 2);

        vm.expectEmit();
        emit AdminTransferred(address(0), admin);
        vm.expectEmit();
        emit VerifierSet(1, address(ecdsa));
        vm.expectEmit();
        emit VerifierSet(2, address(wots));
        new SableVerifierRouter(admin, _schemes(), _impls());
    }

    function test_constructor_reverts() public {
        vm.expectRevert(SableVerifierRouter.ZeroAddress.selector);
        new SableVerifierRouter(address(0), _schemes(), _impls());
        vm.expectRevert(SableVerifierRouter.LengthMismatch.selector);
        new SableVerifierRouter(admin, _schemes(), new address[](1));
    }

    function test_setVerifier() public {
        vm.expectEmit(address(router));
        emit VerifierSet(3, address(0xBEEF));
        vm.prank(admin);
        router.setVerifier(3, address(0xBEEF));
        assertEq(router.verifiers(3), address(0xBEEF));
        vm.expectEmit(address(router));
        emit VerifierSet(1, address(0));
        vm.prank(admin);
        router.setVerifier(1, address(0));
        assertEq(router.verifiers(1), address(0));
    }

    function test_setVerifier_revert_notAdmin() public {
        vm.expectRevert(SableVerifierRouter.NotAdmin.selector);
        router.setVerifier(1, address(0));
    }

    function test_adminTransfer_twoStep() public {
        vm.expectEmit(address(router));
        emit AdminTransferStarted(newAdmin);
        vm.prank(admin);
        router.transferAdmin(newAdmin);
        assertEq(router.pendingAdmin(), newAdmin);
        assertEq(router.admin(), admin);

        vm.expectRevert(SableVerifierRouter.NotPendingAdmin.selector);
        router.acceptAdmin();

        vm.expectEmit(address(router));
        emit AdminTransferred(admin, newAdmin);
        vm.prank(newAdmin);
        router.acceptAdmin();
        assertEq(router.admin(), newAdmin);
        assertEq(router.pendingAdmin(), address(0));

        vm.prank(admin);
        vm.expectRevert(SableVerifierRouter.NotAdmin.selector);
        router.transferAdmin(admin);
    }

    function test_adminTransfer_cancelWithZero() public {
        vm.startPrank(admin);
        router.transferAdmin(newAdmin);
        router.transferAdmin(address(0));
        vm.stopPrank();
        vm.prank(newAdmin);
        vm.expectRevert(SableVerifierRouter.NotPendingAdmin.selector);
        router.acceptAdmin();
        vm.prank(address(0));
        vm.expectRevert(SableVerifierRouter.NotPendingAdmin.selector);
        router.acceptAdmin();
    }

    function test_transferAdmin_revert_notAdmin() public {
        vm.expectRevert(SableVerifierRouter.NotAdmin.selector);
        router.transferAdmin(newAdmin);
    }

    function _ecdsaSig(bytes32 d) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, d);
        return abi.encodePacked(r, s, v);
    }

    function test_verify_routesEcdsa() public view {
        bytes32 d = keccak256("hello");
        assertTrue(router.verify(1, d, abi.encode(signer), _ecdsaSig(d)));
        assertFalse(router.verify(1, d, abi.encode(address(0xdead)), _ecdsaSig(d)));
    }

    function test_verify_routesWots_kat() public view {
        string memory json = vm.readFile("../../kat/proof-vectors.json");
        bytes32 m = vm.parseJsonBytes32(json, ".vectors[0].digest");
        bytes32 root = vm.parseJsonBytes32(json, ".vectors[0].root");
        uint32 leaf = uint32(vm.parseJsonUint(json, ".vectors[0].leaf"));
        bytes memory sig = vm.parseJsonBytes(json, ".vectors[0].sig");
        assertTrue(router.verify(2, m, abi.encode(root, leaf), sig));
        assertFalse(router.verify(2, m, abi.encode(root, leaf + 1), sig));
        assertFalse(router.verify(1, m, abi.encode(root, leaf), sig));
    }

    function test_verify_falseWhenUnsetRevertingOrShort() public {
        assertFalse(router.verify(9, bytes32(0), "", ""));
        RevertingVerifier rv = new RevertingVerifier();
        ShortReturnVerifier sv = new ShortReturnVerifier();
        vm.startPrank(admin);
        router.setVerifier(5, address(rv));
        router.setVerifier(6, address(sv));
        router.setVerifier(7, address(0xC0FFEE)); // no code: empty return
        vm.stopPrank();
        assertFalse(router.verify(5, bytes32(0), "", ""));
        assertFalse(router.verify(6, bytes32(0), "", ""));
        assertFalse(router.verify(7, bytes32(0), "", ""));
    }
}

contract EcdsaVerifierTest is Test {
    EcdsaVerifier ecdsa;
    uint256 pk = 0xB0B;
    address signer;
    uint256 constant N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141;

    function setUp() public {
        ecdsa = new EcdsaVerifier();
        signer = vm.addr(pk);
    }

    function _parts(bytes32 d) internal view returns (uint8 v, bytes32 r, bytes32 s) {
        (v, r, s) = vm.sign(pk, d);
    }

    function test_valid() public view {
        bytes32 d = keccak256("m");
        (uint8 v, bytes32 r, bytes32 s) = _parts(d);
        assertTrue(ecdsa.verify(d, abi.encode(signer), abi.encodePacked(r, s, v)));
    }

    function test_rejects_highS() public view {
        bytes32 d = keccak256("m");
        (uint8 v, bytes32 r, bytes32 s) = _parts(d);
        // malleated twin: (r, n - s, v ^ 1) recovers the same signer but must be refused
        bytes32 s2 = bytes32(N - uint256(s));
        uint8 v2 = v == 27 ? 28 : 27;
        assertEq(ecrecover(d, v2, r, s2), signer);
        assertFalse(ecdsa.verify(d, abi.encode(signer), abi.encodePacked(r, s2, v2)));
    }

    function test_rejects_badV() public view {
        bytes32 d = keccak256("m");
        (uint8 v, bytes32 r, bytes32 s) = _parts(d);
        assertFalse(ecdsa.verify(d, abi.encode(signer), abi.encodePacked(r, s, v - 27)));
        assertFalse(ecdsa.verify(d, abi.encode(signer), abi.encodePacked(r, s, uint8(29))));
        assertFalse(ecdsa.verify(d, abi.encode(signer), abi.encodePacked(r, s, uint8(0))));
    }

    function test_rejects_malformed() public view {
        bytes32 d = keccak256("m");
        (uint8 v, bytes32 r, bytes32 s) = _parts(d);
        bytes memory sig = abi.encodePacked(r, s, v);
        assertFalse(ecdsa.verify(d, abi.encodePacked(signer), sig)); // 20-byte key
        assertFalse(ecdsa.verify(d, abi.encode(signer, uint256(1)), sig)); // 64-byte key
        assertFalse(ecdsa.verify(d, abi.encode(address(0)), sig)); // zero signer
        assertFalse(ecdsa.verify(d, abi.encode(uint256(uint160(signer)) | (1 << 200)), sig)); // dirty upper bits
        assertFalse(ecdsa.verify(d, abi.encode(signer), abi.encodePacked(r, s))); // 64 bytes
        assertFalse(ecdsa.verify(d, abi.encode(signer), abi.encodePacked(sig, uint8(0)))); // 66 bytes
        assertFalse(ecdsa.verify(keccak256("other"), abi.encode(signer), sig));
        assertFalse(ecdsa.verify(d, abi.encode(signer), abi.encodePacked(bytes32(0), s, v))); // r = 0
    }

    function testFuzz_signAndVerify(uint256 key, bytes32 d) public view {
        key = bound(key, 1, N - 1);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, d);
        if (uint256(s) > N / 2) {
            s = bytes32(N - uint256(s));
            v = v == 27 ? 28 : 27;
        }
        assertTrue(ecdsa.verify(d, abi.encode(vm.addr(key)), abi.encodePacked(r, s, v)));
    }
}

contract SableKeysTest is Test {
    SableKeys keys;

    event RootAnnounced(address indexed account, bytes32 root);

    function setUp() public {
        keys = new SableKeys();
    }

    function test_announce() public {
        address a = makeAddr("a");
        vm.expectEmit(address(keys));
        emit RootAnnounced(a, bytes32(uint256(7)));
        vm.prank(a);
        keys.announce(bytes32(uint256(7)));
        assertEq(keys.latestAnnounced(a), bytes32(uint256(7)));
        vm.prank(a);
        keys.announce(bytes32(uint256(8)));
        assertEq(keys.latestAnnounced(a), bytes32(uint256(8)));
        assertEq(keys.latestAnnounced(makeAddr("b")), bytes32(0));
    }
}
