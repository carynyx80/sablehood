// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {WotsVerifier} from "../src/core/WotsVerifier.sol";
import {EcdsaVerifier} from "../src/core/EcdsaVerifier.sol";
import {SableVerifierRouter} from "../src/core/SableVerifierRouter.sol";
import {SableVault} from "../src/core/SableVault.sol";
import {SableKeys} from "../src/core/SableKeys.sol";

/// Stage 1 PQ core deployment (Appendix Q7.6):
///   WotsVerifier -> EcdsaVerifier -> SableVerifierRouter(admin = ROUTER_ADMIN, schemes 1 ECDSA, 2 WOTS+)
///   -> SableVault(verifier = WotsVerifier, owner = VAULT_OWNER) -> SableKeys
///
/// Env: ROUTER_ADMIN, VAULT_OWNER (required); GIT_COMMIT (recorded); DEPLOYMENTS_FILE (optional output path,
/// default ../../deployments/<chainId>.json, or <chainId>.local.json on chain 31337). The `deployments/`
/// directory must exist (forge's fs permissions do not allow creating it): `mkdir -p deployments` at the repo root.
///
///   forge script script/DeployStage1.s.sol --offline --rpc-url $RPC --broadcast --private-key $KEY
///
/// Transaction hashes and blocks are only known after broadcast: `node scripts/build-hashes.mjs
/// --update-deployment` fills them in from forge's broadcast receipts.
contract DeployStage1 is Script {
    struct Deployed {
        address wotsVerifier;
        address ecdsaVerifier;
        address router;
        address vault;
        address keys;
    }

    function run() external returns (Deployed memory d) {
        address routerAdmin = vm.envAddress("ROUTER_ADMIN");
        address vaultOwner = vm.envAddress("VAULT_OWNER");
        require(routerAdmin != address(0) && vaultOwner != address(0), "DeployStage1: zero admin/owner");

        vm.startBroadcast();
        WotsVerifier wots = new WotsVerifier();
        EcdsaVerifier ecdsa = new EcdsaVerifier();
        uint8[] memory schemes = new uint8[](2);
        address[] memory impls = new address[](2);
        schemes[0] = 1;
        impls[0] = address(ecdsa);
        schemes[1] = 2;
        impls[1] = address(wots);
        SableVerifierRouter router = new SableVerifierRouter(routerAdmin, schemes, impls);
        SableVault vault = new SableVault(wots, vaultOwner);
        SableKeys keys = new SableKeys();
        vm.stopBroadcast();

        d = Deployed(address(wots), address(ecdsa), address(router), address(vault), address(keys));
        _check(d, routerAdmin, vaultOwner);
        _write(d, routerAdmin, vaultOwner);
    }

    function _check(Deployed memory d, address routerAdmin, address vaultOwner) internal view {
        require(address(SableVault(payable(d.vault)).verifier()) == d.wotsVerifier, "vault verifier");
        require(SableVault(payable(d.vault)).owner() == vaultOwner, "vault owner");
        require(SableVerifierRouter(d.router).admin() == routerAdmin, "router admin");
        require(SableVerifierRouter(d.router).verifiers(1) == d.ecdsaVerifier, "router scheme 1");
        require(SableVerifierRouter(d.router).verifiers(2) == d.wotsVerifier, "router scheme 2");
        require(
            WotsVerifier(d.wotsVerifier).SIG_BYTES() == 2500 && WotsVerifier(d.wotsVerifier).LEAVES() == 1024, "wots"
        );
    }

    function _write(Deployed memory d, address routerAdmin, address vaultOwner) internal {
        string memory chain = vm.toString(block.chainid);
        string memory path = vm.envOr(
            "DEPLOYMENTS_FILE",
            string.concat("../../deployments/", chain, block.chainid == 31337 ? ".local.json" : ".json")
        );

        string memory c = "contracts";
        vm.serializeAddress(c, "WotsVerifier", d.wotsVerifier);
        vm.serializeAddress(c, "EcdsaVerifier", d.ecdsaVerifier);
        vm.serializeAddress(c, "SableVerifierRouter", d.router);
        vm.serializeAddress(c, "SableVault", d.vault);
        string memory contracts = vm.serializeAddress(c, "SableKeys", d.keys);

        string memory s = "compiler";
        vm.serializeString(s, "solc", "0.8.26");
        vm.serializeBool(s, "optimizer", true);
        vm.serializeUint(s, "optimizerRuns", 10_000);
        vm.serializeBool(s, "viaIR", false);
        string memory compiler = vm.serializeString(s, "evmVersion", "cancun");

        string memory p = "params";
        vm.serializeAddress(p, "routerAdmin", routerAdmin);
        string memory params = vm.serializeAddress(p, "vaultOwner", vaultOwner);

        string memory j = "deployment";
        vm.serializeUint(j, "chainId", block.chainid);
        vm.serializeString(j, "gitCommit", vm.envOr("GIT_COMMIT", string("")));
        vm.serializeString(j, "script", "packages/contracts/script/DeployStage1.s.sol");
        vm.serializeUint(j, "scriptBlock", block.number);
        vm.serializeString(j, "contracts", contracts);
        vm.serializeString(j, "compiler", compiler);
        string memory out = vm.serializeString(j, "params", params);
        vm.writeJson(out, path);
        console2.log("deployment written to", path);
    }
}
