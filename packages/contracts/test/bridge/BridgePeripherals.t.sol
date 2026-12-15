// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IBtcHeaderRelay, ISableSats} from "../../src/bridge/IBtcBridge.sol";
import {DepositRegistry} from "../../src/bridge/DepositRegistry.sol";
import {ReserveLedger} from "../../src/bridge/ReserveLedger.sol";
import {SableSats} from "../../src/bridge/SableSats.sol";
import {BridgeFixture} from "./BridgeFixture.sol";

contract DepositRegistryTest is BridgeFixture {
    function setUp() public {
        deployStack(defaultParams());
    }

    function test_request_and_register() public {
        vm.prank(alice);
        uint32 i = registry.requestAddress();
        assertEq(i, 0);
        vm.prank(bob);
        assertEq(registry.requestAddress(), 1);
        assertEq(registry.nextIndex(), 2);
        assertEq(registry.accountOfIndex(0), alice);
        (bool req, uint32 idx, bytes32 sh) = registry.depositInfo(alice);
        assertTrue(req);
        assertEq(idx, 0);
        assertEq(sh, bytes32(0));
        vm.prank(operator);
        registry.registerScript(alice, 0, keccak256("a"));
        assertEq(registry.accountOf(keccak256("a")), alice);
        assertEq(registry.scriptHashOfIndex(0), keccak256("a"));
        (,, sh) = registry.depositInfo(alice);
        assertEq(sh, keccak256("a"));
        (req,,) = registry.depositInfo(makeAddr("nobody"));
        assertFalse(req);
    }

    function test_reverts() public {
        vm.prank(alice);
        registry.requestAddress();
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(DepositRegistry.AlreadyRequested.selector, 0));
        registry.requestAddress();

        vm.expectRevert(DepositRegistry.OnlyOperator.selector);
        registry.registerScript(alice, 0, keccak256("a"));
        vm.startPrank(operator);
        vm.expectRevert(DepositRegistry.ZeroScriptHash.selector);
        registry.registerScript(alice, 0, bytes32(0));
        vm.expectRevert(abi.encodeWithSelector(DepositRegistry.IndexNotRequested.selector, 5));
        registry.registerScript(alice, 5, keccak256("a"));
        vm.expectRevert(DepositRegistry.AccountMismatch.selector);
        registry.registerScript(bob, 0, keccak256("a"));
        registry.registerScript(alice, 0, keccak256("a"));
        vm.expectRevert(abi.encodeWithSelector(DepositRegistry.IndexAlreadyRegistered.selector, 0));
        registry.registerScript(alice, 0, keccak256("b"));
        vm.stopPrank();

        vm.prank(bob);
        registry.requestAddress();
        vm.prank(operator);
        vm.expectRevert(abi.encodeWithSelector(DepositRegistry.ScriptAlreadyRegistered.selector, keccak256("a")));
        registry.registerScript(bob, 1, keccak256("a"));
    }

    function test_operator_rotation() public {
        address op2 = makeAddr("op2");
        vm.expectRevert(DepositRegistry.OnlyGovernor.selector);
        registry.setOperator(op2);
        vm.prank(governor);
        vm.expectRevert(DepositRegistry.ZeroAddress.selector);
        registry.setOperator(address(0));
        vm.prank(governor);
        registry.setOperator(op2);
        vm.prank(alice);
        registry.requestAddress();
        vm.prank(operator);
        vm.expectRevert(DepositRegistry.OnlyOperator.selector);
        registry.registerScript(alice, 0, keccak256("a"));
        vm.prank(op2);
        registry.registerScript(alice, 0, keccak256("a"));
    }

    function test_constructor_zero() public {
        vm.expectRevert(DepositRegistry.ZeroAddress.selector);
        new DepositRegistry(address(0), operator);
        vm.expectRevert(DepositRegistry.ZeroAddress.selector);
        new DepositRegistry(governor, address(0));
    }
}

contract SableSatsTest is BridgeFixture {
    function setUp() public {
        deployStack(defaultParams());
    }

    function test_only_bridge_mints_and_burns() public {
        assertEq(sats.BRIDGE(), address(bridge));
        assertEq(sats.name(), "Sable Sats");
        assertEq(sats.symbol(), "sbSATS");
        assertEq(sats.decimals(), 0);
        vm.expectRevert(SableSats.OnlyBridge.selector);
        sats.mint(alice, 1);
        vm.prank(governor);
        vm.expectRevert(SableSats.OnlyBridge.selector);
        sats.mint(alice, 1);
        vm.expectRevert(SableSats.OnlyBridge.selector);
        sats.burn(alice, 0);
        vm.prank(address(bridge));
        sats.mint(alice, 7);
        vm.prank(address(bridge));
        sats.burn(alice, 7);
        assertEq(sats.totalSupply(), 0);
    }

    function test_zero_bridge() public {
        vm.expectRevert(SableSats.ZeroBridge.selector);
        new SableSats("a", "b", address(0));
    }
}

contract ReserveLedgerTest is BridgeFixture {
    function setUp() public {
        deployStack(defaultParams());
    }

    function test_attest_checks() public {
        uint256 h = relay().bestHeight();
        bytes32 bh = relay().blockHashAt(h);
        bytes32 prev = relay().blockHashAt(h - 1);
        vm.expectRevert(ReserveLedger.OnlyAttester.selector);
        ledger.attest(h, bh, 1, bytes32(0));
        vm.startPrank(attester);
        vm.expectRevert(ReserveLedger.UnknownBlock.selector);
        ledger.attest(h, keccak256("x"), 1, bytes32(0));
        vm.expectRevert(ReserveLedger.HeightMismatch.selector);
        ledger.attest(h, prev, 1, bytes32(0));
        ledger.attest(h, bh, 5, keccak256("root"));
        vm.expectRevert(ReserveLedger.HeightNotIncreasing.selector);
        ledger.attest(h - 1, prev, 5, bytes32(0));
        vm.stopPrank();
        ReserveLedger.Attestation memory a = ledger.latestAttestation();
        assertEq(a.btcHeight, h);
        assertEq(a.blockHash, bh);
        assertEq(a.totalSats, 5);
        assertEq(a.utxoSetRoot, keccak256("root"));
        assertEq(a.attestedAt, block.timestamp);
    }

    function test_reorged_attestation_block_unhealthy() public {
        // attest a block that is then reorged out: confirmations drop to 0
        BtcChain memory c = chainS;
        mine(6);
        attest(HUGE_RESERVE);
        assertTrue(ledger.reserveHealthy());
        BtcChain memory fork = BtcChain(c.relay, c.tip, c.height, c.time + 1);
        addEmptyBlocks(fork, 7);
        (,, bool confirmed,,,) = ledger.reserveStatus();
        assertFalse(confirmed);
        assertFalse(ledger.reserveHealthy());
    }

    function test_freshness_boundary() public {
        uint256 t = block.timestamp;
        vm.warp(t + 2 hours);
        assertTrue(ledger.reserveHealthy());
        vm.warp(t + 2 hours + 1);
        assertFalse(ledger.reserveHealthy());
    }

    function test_governance() public {
        vm.expectRevert(ReserveLedger.OnlyGovernor.selector);
        ledger.addReserveScript(hex"0020aa", "wsh(...)");
        vm.startPrank(governor);
        vm.expectRevert(ReserveLedger.EmptyScript.selector);
        ledger.addReserveScript("", "");
        ledger.addReserveScript(hex"0020aa", "change");
        assertTrue(ledger.isReserveScript(keccak256(hex"0020aa")));
        assertEq(ledger.reserveScriptCount(), 1);
        vm.expectRevert(ReserveLedger.ScriptAlreadyDeclared.selector);
        ledger.addReserveScript(hex"0020aa", "change");
        vm.expectRevert(ReserveLedger.OutOfBounds.selector);
        ledger.setMaxAttestationAge(10 minutes - 1);
        vm.expectRevert(ReserveLedger.OutOfBounds.selector);
        ledger.setMaxAttestationAge(24 hours + 1);
        ledger.setMaxAttestationAge(10 minutes);
        vm.expectRevert(ReserveLedger.ZeroAddress.selector);
        ledger.setAttester(address(0));
        ledger.setAttester(alice);
        vm.stopPrank();
        assertEq(ledger.attester(), alice);
        vm.prank(alice);
        vm.expectRevert(ReserveLedger.OnlyGovernor.selector);
        ledger.setMaxAttestationAge(1 hours);
    }

    function test_constructor_bounds() public {
        IBtcHeaderRelay r = IBtcHeaderRelay(address(relay()));
        ISableSats s = ISableSats(address(sats));
        vm.expectRevert(ReserveLedger.OutOfBounds.selector);
        new ReserveLedger(r, s, address(bridge), governor, attester, 10 minutes - 1);
        vm.expectRevert(ReserveLedger.ZeroAddress.selector);
        new ReserveLedger(r, s, address(bridge), governor, address(0), 1 hours);
    }
}
