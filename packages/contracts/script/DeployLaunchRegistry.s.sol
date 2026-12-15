// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {LaunchRegistry} from "../src/launch/LaunchRegistry.sol";
import {IPonsV2LaunchFactory} from "../src/launch/IPonsV2.sol";

/// Deploys LaunchRegistry (docs/phases/launchpad.md), bound to one Pons v2 launch factory.
///
/// Env (all required, no defaults):
///   PONS_FACTORY                 Pons v2 launch factory on this chain. Must be confirmed first: [VERIFY] item
///                                L1 in docs/verification-log.md (code at the address, and it answers the
///                                factory's own reads).
///   REGISTRATION_WINDOW_SECONDS  How long after a launch its creator may register it (1 .. 86400).
/// Optional: DEPLOYMENTS_FILE (default ../../deployments/<chainId>.launch.json, "-" to skip writing), GIT_COMMIT.
///
///   forge script script/DeployLaunchRegistry.s.sol --offline --rpc-url $RPC --broadcast --private-key $KEY
///
/// The web app reads the address from deployments/<chainId>.json under contracts.LaunchRegistry; merge the
/// written file's entry into it (the stage deploy scripts own that file).
contract DeployLaunchRegistry is Script {
    error NoCode(address at);
    error NotAPonsFactory(address at);

    function run() external returns (LaunchRegistry reg) {
        address factory = vm.envAddress("PONS_FACTORY");
        uint256 window = vm.envUint("REGISTRATION_WINDOW_SECONDS");
        _preflight(factory);

        vm.startBroadcast();
        reg = new LaunchRegistry(IPonsV2LaunchFactory(factory), window);
        vm.stopBroadcast();

        require(address(reg.ponsFactory()) == factory, "factory");
        require(reg.registrationWindow() == window, "window");

        string memory path = vm.envOr(
            "DEPLOYMENTS_FILE",
            string.concat(
                "../../deployments/",
                vm.toString(block.chainid),
                block.chainid == 31337 ? ".launch.local.json" : ".launch.json"
            )
        );
        if (keccak256(bytes(path)) != keccak256("-")) _write(reg, factory, window, path);
    }

    /// @dev The factory must have code and answer getLaunchedToken with a decodable, empty record for an address
    ///      that is not a launch. This catches a wrong address or a contract with a different ABI before deploying.
    function _preflight(address factory) internal view {
        if (factory.code.length == 0) revert NoCode(factory);
        (bool ok, bytes memory ret) =
            factory.staticcall(abi.encodeCall(IPonsV2LaunchFactory.getLaunchedToken, (address(0xdead))));
        if (!ok || ret.length != 15 * 32) revert NotAPonsFactory(factory);
        IPonsV2LaunchFactory.LaunchedToken memory l = abi.decode(ret, (IPonsV2LaunchFactory.LaunchedToken));
        if (l.exists) revert NotAPonsFactory(factory);
    }

    function _write(LaunchRegistry reg, address factory, uint256 window, string memory path) internal {
        string memory c = "contracts";
        string memory contracts = vm.serializeAddress(c, "LaunchRegistry", address(reg));
        string memory p = "params";
        vm.serializeAddress(p, "ponsFactory", factory);
        string memory params = vm.serializeUint(p, "registrationWindowSeconds", window);
        string memory o = "out";
        vm.serializeUint(o, "chainId", block.chainid);
        vm.serializeString(o, "gitCommit", vm.envOr("GIT_COMMIT", string("unknown")));
        vm.serializeString(o, "params", params);
        string memory out = vm.serializeString(o, "contracts", contracts);
        vm.writeJson(out, path);
        console2.log("deployment written to", path);
    }
}
