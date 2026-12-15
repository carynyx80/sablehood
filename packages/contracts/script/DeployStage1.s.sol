// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {console2} from "forge-std/Script.sol";
import {DeployPlan} from "./DeployPlan.sol";
import {WotsVerifier} from "../src/core/WotsVerifier.sol";
import {EcdsaVerifier} from "../src/core/EcdsaVerifier.sol";
import {SableVerifierRouter} from "../src/core/SableVerifierRouter.sol";
import {SableVault} from "../src/core/SableVault.sol";
import {SableKeys} from "../src/core/SableKeys.sol";

/// Stage 1 PQ core deployment (Appendix Q7.6):
///   WotsVerifier -> EcdsaVerifier -> SableVerifierRouter(admin = ROUTER_ADMIN, schemes 1 ECDSA, 2 WOTS+)
///   -> SableVault(verifier = WotsVerifier, owner = VAULT_OWNER) -> SableKeys
///
/// Two modes:
///
/// Planned (GOVERNANCE_FILE set; the mode the deploy pipeline uses, see DeployPlan and docs/deploy.md): the
/// WotsVerifier from the governance step is reused, ROUTER_ADMIN is the SableGovernor and VAULT_OWNER the
/// SableMultisig read from the governance file (ROUTER_ADMIN / VAULT_OWNER env, if set, must equal them). The
/// deployer and its nonce must match the plan, and every address must equal the planned one. Output:
/// <DEPLOYMENTS_OUT_DIR>/<chainId>.stage1.json.
///
/// Standalone (no GOVERNANCE_FILE; local stacks and e2e): deploys all five contracts. Env: ROUTER_ADMIN,
/// VAULT_OWNER (required); DEPLOYMENTS_FILE (optional output path, default ../../deployments/<chainId>.json, or
/// <chainId>.local.json on chain 31337).
///
/// Both: GIT_COMMIT (recorded). The `deployments/` directory must exist: `mkdir -p deployments` at the repo root.
///
/// VAULT_OWNER can do exactly one thing: `sweepSurplus(token, to)`, moving tokens the vault holds beyond what it
/// owes its accounts (tokens sent to it by mistake). It cannot touch account balances, roots or delays, and the
/// governor refuses the vault as a target. It is immutable and must be non-zero.
///
///   forge script script/DeployStage1.s.sol --rpc-url $RPC --private-key $KEY [--broadcast --slow]
///
/// Transaction hashes and blocks are only known after broadcast: `node scripts/build-hashes.mjs
/// --update-deployment` fills them in from forge's broadcast receipts.
contract DeployStage1 is DeployPlan {
    struct Deployed {
        address wotsVerifier;
        address ecdsaVerifier;
        address router;
        address vault;
        address keys;
    }

    function run() external returns (Deployed memory d) {
        string memory govFile = vm.envOr("GOVERNANCE_FILE", string(""));
        if (bytes(govFile).length != 0) {
            Plan memory p = readPlan(govFile);
            address envAdmin = vm.envOr("ROUTER_ADMIN", address(0));
            address envOwner = vm.envOr("VAULT_OWNER", address(0));
            require(envAdmin == address(0) || envAdmin == p.governor, "DeployStage1: ROUTER_ADMIN must be the governor");
            require(envOwner == address(0) || envOwner == p.multisig, "DeployStage1: VAULT_OWNER must be the multisig");
            d = deployPlanned(p);
            _write(d, p.governor, p.multisig, stageFile(deploymentsOutDir(), "stage1"));
            return d;
        }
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
        string memory chain = vm.toString(block.chainid);
        _write(
            d,
            routerAdmin,
            vaultOwner,
            vm.envOr(
                "DEPLOYMENTS_FILE",
                string.concat("../../deployments/", chain, block.chainid == 31337 ? ".local.json" : ".json")
            )
        );
    }

    /// Planned stage 1: router admin = governor, vault owner = multisig, WotsVerifier from the governance step.
    function deployPlanned(Plan memory p) public returns (Deployed memory d) {
        beginPlanned(p, SLOT_ECDSA);
        EcdsaVerifier ecdsa = new EcdsaVerifier();
        uint8[] memory schemes = new uint8[](2);
        address[] memory impls = new address[](2);
        schemes[0] = 1;
        impls[0] = address(ecdsa);
        schemes[1] = 2;
        impls[1] = p.wotsVerifier;
        SableVerifierRouter router = new SableVerifierRouter(p.governor, schemes, impls);
        SableVault vault = new SableVault(WotsVerifier(p.wotsVerifier), p.multisig);
        SableKeys keys = new SableKeys();
        vm.stopBroadcast();

        d = Deployed(p.wotsVerifier, address(ecdsa), address(router), address(vault), address(keys));
        requirePlanned(p, SLOT_ECDSA, d.ecdsaVerifier);
        requirePlanned(p, SLOT_ROUTER, d.router);
        requirePlanned(p, SLOT_VAULT, d.vault);
        requirePlanned(p, SLOT_KEYS, d.keys);
        _check(d, p.governor, p.multisig);
        require(SableVerifierRouter(d.router).pendingAdmin() == address(0), "router pending admin");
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

    function _write(Deployed memory d, address routerAdmin, address vaultOwner, string memory path) internal {
        string memory c = "contracts";
        vm.serializeAddress(c, "WotsVerifier", d.wotsVerifier);
        vm.serializeAddress(c, "EcdsaVerifier", d.ecdsaVerifier);
        vm.serializeAddress(c, "SableVerifierRouter", d.router);
        vm.serializeAddress(c, "SableVault", d.vault);
        string memory contracts = vm.serializeAddress(c, "SableKeys", d.keys);

        string memory compiler = serializeCompiler();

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
