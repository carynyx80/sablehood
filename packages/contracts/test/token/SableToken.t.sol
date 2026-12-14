// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {IERC20Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";
import {SableToken} from "../../src/token/SableToken.sol";

contract SableTokenTest is Test {
    SableToken t;
    address holder = makeAddr("holder");
    address bob = makeAddr("bob");
    uint256 constant SUPPLY = 1_000e18; // test value only

    event Transfer(address indexed from, address indexed to, uint256 value);

    function setUp() public {
        t = new SableToken("Test Sable", "tSABLE", SUPPLY, holder);
    }

    function test_constructor() public {
        assertEq(t.name(), "Test Sable");
        assertEq(t.symbol(), "tSABLE");
        assertEq(t.decimals(), 18);
        assertEq(t.totalSupply(), SUPPLY);
        assertEq(t.balanceOf(holder), SUPPLY);
        vm.expectEmit(true, true, true, true);
        emit Transfer(address(0), bob, 5);
        new SableToken("a", "b", 5, bob);
    }

    function test_constructor_reverts() public {
        vm.expectRevert(SableToken.ZeroRecipient.selector);
        new SableToken("a", "b", 1, address(0));
        vm.expectRevert(SableToken.ZeroSupply.selector);
        new SableToken("a", "b", 0, bob);
    }

    function test_burn() public {
        vm.prank(holder);
        t.burn(100);
        assertEq(t.totalSupply(), SUPPLY - 100);
        assertEq(t.balanceOf(holder), SUPPLY - 100);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(IERC20Errors.ERC20InsufficientBalance.selector, bob, 0, 1));
        t.burn(1);
    }

    function test_burnFrom() public {
        vm.prank(holder);
        t.approve(bob, 10);
        vm.prank(bob);
        t.burnFrom(holder, 10);
        assertEq(t.totalSupply(), SUPPLY - 10);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(IERC20Errors.ERC20InsufficientAllowance.selector, bob, 0, 1));
        t.burnFrom(holder, 1);
    }

    /// No mint authority, owner, pause, blacklist or tax hooks exist.
    function test_noPrivilegedFunctions() public {
        bytes[6] memory calls = [
            abi.encodeWithSignature("mint(address,uint256)", bob, 1),
            abi.encodeWithSignature("owner()"),
            abi.encodeWithSignature("pause()"),
            abi.encodeWithSignature("blacklist(address)", bob),
            abi.encodeWithSignature("setTax(uint256)", 1),
            abi.encodeWithSignature("enableTrading()")
        ];
        for (uint256 i = 0; i < calls.length; ++i) {
            (bool ok,) = address(t).call(calls[i]);
            assertFalse(ok);
        }
        assertEq(t.totalSupply(), SUPPLY);
    }

    function testFuzz_transferNoTax(uint256 amount) public {
        amount = bound(amount, 0, SUPPLY);
        vm.prank(holder);
        t.transfer(bob, amount);
        assertEq(t.balanceOf(bob), amount);
        assertEq(t.balanceOf(holder), SUPPLY - amount);
        assertEq(t.totalSupply(), SUPPLY);
    }
}
