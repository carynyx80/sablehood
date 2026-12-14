// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {FeeCollector} from "../../src/perps/FeeCollector.sol";
import {MockSats} from "./mocks/MockSats.sol";

contract FeeCollectorTest is Test {
    MockSats internal sats;
    FeeCollector internal fc;
    address internal gov = makeAddr("governor");
    address internal router = makeAddr("feeRouter");
    address internal router2 = makeAddr("feeRouter2");

    event Released(address indexed recipient, uint256 amount);
    event RecipientUpdated(address indexed oldRecipient, address indexed newRecipient);

    function setUp() public {
        sats = new MockSats();
        fc = new FeeCollector(IERC20(address(sats)), gov, router);
    }

    function test_constructor() public {
        assertEq(address(fc.sats()), address(sats));
        assertEq(fc.governor(), gov);
        assertEq(fc.recipient(), router);
        vm.expectRevert(FeeCollector.ZeroAddress.selector);
        new FeeCollector(IERC20(address(0)), gov, router);
        vm.expectRevert(FeeCollector.ZeroAddress.selector);
        new FeeCollector(IERC20(address(sats)), address(0), router);
        vm.expectRevert(FeeCollector.ZeroAddress.selector);
        new FeeCollector(IERC20(address(sats)), gov, address(0));
    }

    function test_release_sendsWholeBalanceToRecipient_anyoneCanCall() public {
        sats.mint(address(fc), 12_345);
        vm.expectEmit(true, false, false, true, address(fc));
        emit Released(router, 12_345);
        vm.prank(makeAddr("anyone"));
        assertEq(fc.release(), 12_345);
        assertEq(sats.balanceOf(router), 12_345);
        assertEq(sats.balanceOf(address(fc)), 0);
        vm.expectRevert(FeeCollector.NothingToRelease.selector);
        fc.release();
    }

    function test_setRecipient_onlyGovernor() public {
        vm.expectRevert(FeeCollector.NotGovernor.selector);
        fc.setRecipient(router2);
        vm.prank(gov);
        vm.expectRevert(FeeCollector.ZeroAddress.selector);
        fc.setRecipient(address(0));
        vm.expectEmit(true, true, false, false, address(fc));
        emit RecipientUpdated(router, router2);
        vm.prank(gov);
        fc.setRecipient(router2);
        sats.mint(address(fc), 7);
        fc.release();
        assertEq(sats.balanceOf(router2), 7);
        assertEq(sats.balanceOf(router), 0);
    }
}
