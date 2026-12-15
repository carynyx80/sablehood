// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {DeployLaunchRegistry} from "../../script/DeployLaunchRegistry.s.sol";
import {LaunchRegistry} from "../../src/launch/LaunchRegistry.sol";
import {PonsV2FactoryStandin, StandinBtc, StandinCurve} from "./PonsV2Standin.sol";

contract DeployLaunchRegistryTest is Test {
    DeployLaunchRegistry internal script;

    function setUp() public {
        script = new DeployLaunchRegistry();
        vm.setEnv("DEPLOYMENTS_FILE", "-");
        vm.setEnv("REGISTRATION_WINDOW_SECONDS", "3600");
        vm.setEnv("BTC_PAIR_TOKEN", vm.toString(address(new StandinBtc())));
    }

    function test_deploys_againstAPonsShapedFactory() public {
        PonsV2FactoryStandin pons = new PonsV2FactoryStandin();
        address btc = address(new StandinBtc());
        LaunchRegistry reg = script.deploy(address(pons), btc, 3600, "-");
        assertEq(address(reg.ponsFactory()), address(pons));
        assertEq(reg.pairToken(), btc);
        assertEq(reg.registrationWindow(), 3600);
    }

    function test_refuses_btcPairWithoutCode() public {
        PonsV2FactoryStandin pons = new PonsV2FactoryStandin();
        address notAToken = makeAddr("wbtc-on-another-chain");
        vm.expectRevert(abi.encodeWithSelector(DeployLaunchRegistry.NoPairTokenCode.selector, notAToken));
        script.deploy(address(pons), notAToken, 3600, "-");
    }

    function test_refuses_addressWithoutCode() public {
        address eoa = makeAddr("eoa");
        vm.setEnv("PONS_FACTORY", vm.toString(eoa));
        vm.expectRevert(abi.encodeWithSelector(DeployLaunchRegistry.NoCode.selector, eoa));
        script.run();
    }

    function test_refuses_contractWithAnotherAbi() public {
        StandinCurve notAFactory = new StandinCurve(address(this));
        vm.setEnv("PONS_FACTORY", vm.toString(address(notAFactory)));
        vm.expectRevert(abi.encodeWithSelector(DeployLaunchRegistry.NotAPonsFactory.selector, address(notAFactory)));
        script.run();
    }
}
