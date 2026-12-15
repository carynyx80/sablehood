// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {LaunchRegistry} from "../../src/launch/LaunchRegistry.sol";
import {IPonsV2LaunchFactory} from "../../src/launch/IPonsV2.sol";
import {
    ForgingFactory,
    LaunchForwarderStandin,
    PonsV2FactoryStandin,
    StandinBtc,
    StandinCurve
} from "./PonsV2Standin.sol";

contract LaunchRegistryTest is Test {
    PonsV2FactoryStandin internal pons;
    LaunchForwarderStandin internal router;
    LaunchRegistry internal reg;
    address internal btc;

    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    uint256 internal constant WINDOW = 1 hours;

    event LaunchRegistered(
        address indexed token, address indexed creator, address indexed curve, uint256 launchedAt, uint256 index
    );

    function setUp() public {
        vm.warp(1_800_000_000);
        pons = new PonsV2FactoryStandin();
        router = new LaunchForwarderStandin(pons);
        pons.setLaunchForwarder(address(router));
        btc = address(new StandinBtc());
        reg = new LaunchRegistry(IPonsV2LaunchFactory(address(pons)), btc, WINDOW);
    }

    function _launchAs(address who) internal returns (address token, address curve) {
        return _launchPairedAs(who, btc);
    }

    function _launchPairedAs(address who, address pair) internal returns (address token, address curve) {
        vm.prank(who);
        (token, curve) = pons.launchToken("T", address(0), pair);
    }

    // ------------------------------------------------------------------ constructor

    function test_constructor_rejectsZeroFactory() public {
        vm.expectRevert(LaunchRegistry.ZeroAddress.selector);
        new LaunchRegistry(IPonsV2LaunchFactory(address(0)), btc, WINDOW);
    }

    function test_constructor_rejectsZeroPairToken() public {
        vm.expectRevert(LaunchRegistry.ZeroAddress.selector);
        new LaunchRegistry(IPonsV2LaunchFactory(address(pons)), address(0), WINDOW);
    }

    function test_constructor_rejectsBadWindow() public {
        vm.expectRevert(abi.encodeWithSelector(LaunchRegistry.BadWindow.selector, 0));
        new LaunchRegistry(IPonsV2LaunchFactory(address(pons)), btc, 0);
        uint256 tooLong = reg.MAX_REGISTRATION_WINDOW() + 1;
        vm.expectRevert(abi.encodeWithSelector(LaunchRegistry.BadWindow.selector, tooLong));
        new LaunchRegistry(IPonsV2LaunchFactory(address(pons)), btc, tooLong);
    }

    function test_constructor_storesImmutables() public view {
        assertEq(address(reg.ponsFactory()), address(pons));
        assertEq(reg.pairToken(), btc);
        assertEq(reg.registrationWindow(), WINDOW);
        assertEq(reg.launchCount(), 0);
    }

    // ------------------------------------------------------------------ happy paths

    function test_register_directLaunch() public {
        (address token, address curve) = _launchAs(alice);
        vm.expectEmit(true, true, true, true, address(reg));
        emit LaunchRegistered(token, alice, curve, block.timestamp, 0);
        vm.prank(alice);
        uint256 idx = reg.register(token);
        assertEq(idx, 0);
        assertTrue(reg.isRegistered(token));
        assertEq(reg.launchCount(), 1);
        assertEq(reg.launchAt(0), token);
        LaunchRegistry.Entry memory e = reg.entryOf(token);
        assertEq(e.creator, alice);
        assertEq(e.curve, curve);
        assertEq(e.launchedAt, block.timestamp);
        assertEq(e.registeredAt, block.timestamp);
        assertEq(e.index, 0);
    }

    function test_register_viaLaunchAndBuyRouter_keepsUserAsCreator() public {
        vm.prank(alice);
        (address token,) = router.launchAndBuy("T", alice, btc);
        assertEq(pons.getLaunchedToken(token).deployer, alice, "Pons records the user, not the router");
        vm.prank(alice);
        reg.register(token);
        assertEq(reg.entryOf(token).creator, alice);
    }

    function test_register_deployerStillCreatorAfterFeeRecipientTransfer() public {
        (address token,) = _launchAs(alice);
        vm.prank(alice);
        pons.transferCreatorFeeRecipient(token, bob);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(LaunchRegistry.NotLaunchCreator.selector, bob, alice));
        reg.register(token);
        vm.prank(alice);
        reg.register(token);
    }

    function test_register_atWindowEdge() public {
        (address token,) = _launchAs(alice);
        vm.warp(block.timestamp + WINDOW);
        vm.prank(alice);
        reg.register(token);
        assertTrue(reg.isRegistered(token));
    }

    function test_launches_paging() public {
        address[] memory toks = new address[](5);
        for (uint256 i; i < 5; ++i) {
            (toks[i],) = _launchAs(alice);
            vm.prank(alice);
            reg.register(toks[i]);
        }
        address[] memory p = reg.launches(1, 3);
        assertEq(p.length, 3);
        assertEq(p[0], toks[1]);
        assertEq(p[2], toks[3]);
        p = reg.launches(3, 100);
        assertEq(p.length, 2);
        assertEq(p[1], toks[4]);
        assertEq(reg.launches(5, 10).length, 0);
        assertEq(reg.launches(type(uint256).max, 1).length, 0);
    }

    // ------------------------------------------------------------------ refusals

    function test_register_rejectsSomeoneElsesToken() public {
        (address token,) = _launchAs(alice);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(LaunchRegistry.NotLaunchCreator.selector, bob, alice));
        reg.register(token);
    }

    function test_register_acceptsTheBtcPair() public {
        (address token,) = _launchPairedAs(alice, btc);
        assertEq(pons.getLaunchedToken(token).pairToken, btc);
        vm.prank(alice);
        reg.register(token);
        assertTrue(reg.isRegistered(token));
    }

    function test_register_rejectsEthPairedLaunch() public {
        (address token,) = _launchPairedAs(alice, address(0));
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(LaunchRegistry.WrongPairToken.selector, token, address(0), btc));
        reg.register(token);
        assertFalse(reg.isRegistered(token));
    }

    function test_register_rejectsOtherPairToken() public {
        address usdg = address(new StandinBtc());
        (address token,) = _launchPairedAs(alice, usdg);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(LaunchRegistry.WrongPairToken.selector, token, usdg, btc));
        reg.register(token);
    }

    function test_register_rejectsWrongPairViaRouter() public {
        vm.prank(alice);
        (address token,) = router.launchAndBuy("T", alice, address(0));
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(LaunchRegistry.WrongPairToken.selector, token, address(0), btc));
        reg.register(token);
    }

    function test_register_rejectsUnknownToken() public {
        address notPons = makeAddr("random-erc20");
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(LaunchRegistry.NotAPonsLaunch.selector, notPons));
        reg.register(notPons);
    }

    function test_register_rejectsAfterWindow() public {
        (address token,) = _launchAs(alice);
        uint256 launchedAt = block.timestamp;
        vm.warp(launchedAt + WINDOW + 1);
        vm.prank(alice);
        vm.expectRevert(
            abi.encodeWithSelector(LaunchRegistry.RegistrationClosed.selector, launchedAt, launchedAt + WINDOW)
        );
        reg.register(token);
    }

    function test_register_rejectsTwice() public {
        (address token,) = _launchAs(alice);
        vm.startPrank(alice);
        reg.register(token);
        vm.expectRevert(abi.encodeWithSelector(LaunchRegistry.AlreadyRegistered.selector, token));
        reg.register(token);
        vm.stopPrank();
    }

    function test_register_rejectsCurveThatPointsElsewhere() public {
        (address token, address curve) = _launchAs(alice);
        StandinCurve(curve).forceToken(makeAddr("other"));
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(LaunchRegistry.CurveMismatch.selector, token, curve));
        reg.register(token);
    }

    function test_register_bindsToOneFactory() public {
        // A forged factory that vouches for anything cannot be used against the real registry...
        ForgingFactory forger = new ForgingFactory();
        address fake = makeAddr("fake-token");
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(LaunchRegistry.NotAPonsLaunch.selector, fake));
        reg.register(fake);

        // ...and a registry pointed at the forger still checks the curve back against it.
        (address token, address curve) = _launchAs(alice);
        forger.setCurve(curve);
        forger.setPairToken(btc);
        LaunchRegistry forged = new LaunchRegistry(IPonsV2LaunchFactory(address(forger)), btc, WINDOW);
        vm.prank(alice, alice);
        vm.expectRevert(abi.encodeWithSelector(LaunchRegistry.CurveMismatch.selector, token, curve));
        forged.register(token);
    }

    function testFuzz_onlyTheLauncherCanRegister(address caller, uint32 dt) public {
        vm.assume(caller != alice);
        (address token,) = _launchAs(alice);
        vm.warp(block.timestamp + (uint256(dt) % (WINDOW + 1)));
        vm.prank(caller);
        vm.expectRevert(abi.encodeWithSelector(LaunchRegistry.NotLaunchCreator.selector, caller, alice));
        reg.register(token);
    }

    function testFuzz_onlyTheBtcPairIsListed(address pair) public {
        vm.assume(pair != btc);
        (address token,) = _launchPairedAs(alice, pair);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(LaunchRegistry.WrongPairToken.selector, token, pair, btc));
        reg.register(token);
    }
}
