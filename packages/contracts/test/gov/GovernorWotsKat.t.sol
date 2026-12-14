// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test, console2} from "forge-std/Test.sol";
import {SableGovernor} from "../../src/gov/SableGovernor.sol";
import {WotsVerifierStub} from "./utils/WotsVerifierStub.sol";

/// Cross-language lock for govDigest. Reads `kat/digests.json` (repo root) and, if it has a `governor` entry,
/// checks every case. Skips cleanly when the file or the entry does not exist yet.
///
/// Expected shape (`governor` is one object or an array of objects; integers as JSON numbers or decimal/hex
/// strings, bytes lowercase 0x-hex):
///   { "chainId": 4663, "governor": "0x…", "proposalId": 1, "target": "0x…", "callData": "0x…",
///     "eta": 1700000000, "digest": "0x…" }
contract GovernorWotsKatTest is Test {
    string constant PATH = "../../kat/digests.json";

    function test_kat_govDigest() public {
        bool present;
        // vm.exists reverts (permission check) when the kat/ directory itself does not exist yet.
        try vm.exists(PATH) returns (bool e) {
            present = e;
        } catch {
            present = false;
        }
        if (!present) {
            console2.log("kat/digests.json not present; skipping governor KAT");
            vm.skip(true);
            return;
        }
        string memory json = vm.readFile(PATH);
        if (!vm.keyExistsJson(json, ".governor")) {
            console2.log("kat/digests.json has no governor entry; skipping governor KAT");
            vm.skip(true);
            return;
        }
        uint256 checked;
        if (vm.keyExistsJson(json, ".governor[0]")) {
            for (uint256 i = 0; vm.keyExistsJson(json, string.concat(".governor[", vm.toString(i), "]")); ++i) {
                _check(json, string.concat(".governor[", vm.toString(i), "]"));
                ++checked;
            }
        } else {
            _check(json, ".governor");
            ++checked;
        }
        assertGt(checked, 0);
        console2.log("governor KAT cases checked:", checked);
    }

    function _check(string memory json, string memory k) internal {
        uint256 chainId = vm.parseJsonUint(json, string.concat(k, ".chainId"));
        address govAddr = vm.parseJsonAddress(json, string.concat(k, ".governor"));
        uint256 proposalId = vm.parseJsonUint(json, string.concat(k, ".proposalId"));
        address target = vm.parseJsonAddress(json, string.concat(k, ".target"));
        bytes memory callData = vm.parseJsonBytes(json, string.concat(k, ".callData"));
        uint256 eta = vm.parseJsonUint(json, string.concat(k, ".eta"));
        bytes32 digest = vm.parseJsonBytes32(json, string.concat(k, ".digest"));

        // Independent re-implementation of the spec formula (section 4.4).
        bytes32 local = keccak256(
            abi.encode(
                keccak256("sablehold/v1/governor"), chainId, govAddr, proposalId, target, keccak256(callData), eta
            )
        );
        assertEq(local, digest, "spec formula != KAT");

        // The contract's own view, deployed at the KAT address on the KAT chain id.
        uint256 prevChain = block.chainid;
        vm.chainId(chainId);
        // computeGovDigest depends only on chain id and address; deploy once per KAT address.
        if (govAddr.code.length == 0) _deployAt(govAddr);
        assertEq(SableGovernor(govAddr).computeGovDigest(proposalId, target, callData, uint64(eta)), digest);
        vm.chainId(prevChain);
    }

    function _deployAt(address govAddr) internal {
        WotsVerifierStub ver = new WotsVerifierStub();
        bytes memory args = abi.encode(
            makeAddr("kat-multisig"),
            address(ver),
            keccak256("kat-root"),
            address(0),
            uint64(48 hours),
            uint64(24 hours),
            new SableGovernor.AllowEntry[](0)
        );
        deployCodeTo("SableGovernor.sol:SableGovernor", args, govAddr);
    }
}
