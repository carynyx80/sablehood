// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {BtcHeaderRelayMainnet} from "../../src/bridge/BtcHeaderRelay.sol";
import {SableBridge} from "../../src/bridge/SableBridge.sol";
import {BridgeFixture} from "./BridgeFixture.sol";

interface VmCool {
    function cool(address target) external;
}

/// @notice Measures local Foundry execution gas for submitHeaders (real mainnet headers) and proveDeposit /
///         provePayout (synthetic regtest transactions of several sizes). Writes docs/measurements/btc.json only
///         with WRITE_MEASUREMENTS=1 (`WRITE_MEASUREMENTS=1 forge test --offline --match-contract BridgeGasTest`).
///         Every measured call starts with cold storage (vm.cool) on all stack contracts.
contract BridgeGasTest is BridgeFixture {
    string internal constant OUT = "../../docs/measurements/btc.json";
    string internal constant NOTE = "local Foundry execution gas, not chain-measured";

    function _coolAll() internal {
        VmCool c = VmCool(address(vm));
        c.cool(address(bridge));
        c.cool(address(relay()));
        c.cool(address(ledger));
        c.cool(address(sats));
        c.cool(address(registry));
    }

    function _calldataGas(bytes memory data) internal pure returns (uint256 g) {
        for (uint256 i = 0; i < data.length; ++i) {
            g += data[i] == 0 ? 4 : 16;
        }
    }

    function _priorTimestamps(string memory k) internal pure returns (uint32[] memory out) {
        uint256[] memory raw = vm.parseJsonUintArray(k, ".chains.early.checkpoint.priorTimestamps");
        out = new uint32[](raw.length);
        for (uint256 i = 0; i < raw.length; ++i) {
            out[i] = uint32(raw[i]);
        }
    }

    function _relayFromCheckpoint(string memory k) internal returns (BtcHeaderRelayMainnet) {
        return new BtcHeaderRelayMainnet(
            jb(k, ".chains.early.checkpoint.header"),
            ju(k, ".chains.early.checkpoint.height"),
            ju(k, ".chains.early.checkpoint.chainwork"),
            _priorTimestamps(k)
        );
    }

    string internal entries;

    function _record(string memory key, string memory what, uint256 execGas, bytes memory data) internal {
        string memory o = key;
        vm.serializeString(o, "operation", what);
        vm.serializeUint(o, "executionGas", execGas);
        vm.serializeUint(o, "calldataBytes", data.length);
        string memory j = vm.serializeUint(o, "estimatedL2TxGas", execGas + 21_000 + _calldataGas(data));
        entries = vm.serializeString("cases", key, j);
    }

    function _headersCase(string memory k, string memory key, uint256 skip, uint256 n) internal {
        BtcHeaderRelayMainnet r = _relayFromCheckpoint(k);
        bytes memory all = jb(k, ".chains.early.afterCheckpoint.headers");
        if (skip > 0) r.submitHeaders(slice(all, 0, skip * 80));
        bytes memory batch = slice(all, skip * 80, (skip + n) * 80);
        VmCool(address(vm)).cool(address(r));
        r.submitHeaders(batch);
        uint256 g = vm.lastCallGas().gasTotalUsed;
        _record(
            key,
            string.concat(
                "submitHeaders: ",
                vm.toString(n),
                " real mainnet header(s) from height ",
                vm.toString(2017 + skip),
                " (BtcHeaderRelayMainnet)"
            ),
            g,
            abi.encodeCall(r.submitHeaders, (batch))
        );
    }

    function _depositCase(string memory key, uint256 nIn, uint256 nOut, uint256 fillers) internal {
        bytes32 sh = register(alice);
        bytes[] memory s = new bytes[](nOut);
        uint64[] memory v = new uint64[](nOut);
        s[0] = p2wsh(sh);
        v[0] = 100_000;
        for (uint256 i = 1; i < nOut; ++i) {
            s[i] = p2wpkh(bytes20(keccak256(abi.encode(key, i))));
            v[i] = uint64(1000 + i);
        }
        bytes memory raw = buildTx(uint256(keccak256(bytes(key))), nIn, s, v);
        BtcChain memory c = chainS;
        Inclusion memory inc = includeTx(c, raw, fillers, fillers / 2, 6);
        chainS = c;
        attest(HUGE_RESERVE);
        _coolAll();
        uint256 id = bridge.proveDeposit(inc.blockHash, inc.raw, inc.proof, inc.txIndex, 0);
        uint256 g = vm.lastCallGas().gasTotalUsed;
        assertEq(uint8(bridge.getDeposit(id).state), uint8(SableBridge.DepositState.Minted));
        _record(
            key,
            string.concat(
                "proveDeposit (mints): ",
                vm.toString(raw.length),
                "-byte stripped tx, ",
                vm.toString(nIn),
                " inputs, ",
                vm.toString(nOut),
                " outputs, Merkle proof depth ",
                vm.toString(inc.proof.length)
            ),
            g,
            abi.encodeCall(bridge.proveDeposit, (inc.blockHash, inc.raw, inc.proof, inc.txIndex, 0))
        );
    }

    function _payoutCase(string memory key, uint256 n) internal {
        bytes[] memory s = new bytes[](n);
        uint64[] memory v = new uint64[](n);
        uint256[] memory ids = new uint256[](n);
        uint32[] memory vouts = new uint32[](n);
        for (uint256 i = 0; i < n; ++i) {
            s[i] = p2wpkh(bytes20(keccak256(abi.encode("payout", key, i))));
            vm.prank(alice);
            ids[i] = bridge.requestWithdrawal(s[i], 30_000, 1_000);
            v[i] = 29_000;
            // casting to uint32 is safe: i < n <= 64
            // forge-lint: disable-next-line(unsafe-typecast)
            vouts[i] = uint32(i);
        }
        BtcChain memory c = chainS;
        Inclusion memory inc = includeTx(c, payoutTx(s, v), 4, 2, 6);
        chainS = c;
        _coolAll();
        bridge.provePayout(ids, inc.blockHash, inc.raw, inc.proof, inc.txIndex, vouts, reservePrev());
        uint256 g = vm.lastCallGas().gasTotalUsed;
        _record(
            key,
            string.concat(
                "provePayout: ",
                vm.toString(n),
                " withdrawal(s) in one ",
                vm.toString(inc.raw.length),
                "-byte tx spending 2 reserve outputs (declared reserve script + registered deposit script) of one ",
                vm.toString(reserveFunding.length),
                "-byte previous tx"
            ),
            g,
            abi.encodeCall(
                bridge.provePayout, (ids, inc.blockHash, inc.raw, inc.proof, inc.txIndex, vouts, reservePrev())
            )
        );
    }

    function test_write_gas_measurements() public {
        string memory k = katJson();
        _headersCase(k, "submitHeaders_1", 0, 1);
        _headersCase(k, "submitHeaders_10", 0, 10);
        _headersCase(k, "submitHeaders_100", 0, 100);
        // a 1-header batch that is the retarget boundary 4032 (checks new bits, starts epoch)
        _headersCase(k, "submitHeaders_1_at_retarget_4032", 2015, 1);

        deployStack(defaultParams());
        // first ever mint: zero-to-nonzero writes for supply, counters and the recipient balance
        _depositCase("proveDeposit_1in_2out_depth3_firstMint", 1, 2, 4);
        _depositCase("proveDeposit_1in_2out_depth3", 1, 2, 4);
        _depositCase("proveDeposit_2in_2out_depth11", 2, 2, 1500);
        _depositCase("proveDeposit_10in_3out_depth3", 10, 3, 4);
        _depositCase("proveDeposit_50in_10out_depth3", 50, 10, 4);
        _depositCase("proveDeposit_200in_2out_depth3", 200, 2, 4);
        _payoutCase("provePayout_1", 1);
        _payoutCase("provePayout_10", 10);

        string memory root = "root";
        vm.serializeString(root, "label", NOTE);
        vm.serializeString(
            root,
            "method",
            "WRITE_MEASUREMENTS=1 forge test --offline --match-contract BridgeGasTest; executionGas = vm.lastCallGas().gasTotalUsed of the "
            "external call with all stack contracts' storage cooled (vm.cool); estimatedL2TxGas adds 21000 + calldata "
            "(16/4 gas per byte) and excludes any L1 data-posting component of Robinhood Chain fees"
        );
        vm.serializeString(
            root, "compiler", "solc 0.8.26, optimizer runs 10000, evm cancun (packages/contracts/foundry.toml)"
        );
        vm.serializeString(
            root,
            "headerData",
            "kat/btc.json chains.early (mainnet blocks 2017.., checkpoint 2016; sources recorded in kat meta)"
        );
        vm.serializeString(
            root,
            "depositData",
            "synthetic regtest-difficulty transactions on a SIGNET_MODE relay (BridgeFixture); outputs and inputs are "
            "test constructions, not mainnet transactions"
        );
        string memory out = vm.serializeString(root, "cases", entries);
        if (vm.envOr("WRITE_MEASUREMENTS", false)) {
            vm.createDir("../../docs/measurements", true);
            vm.writeJson(out, OUT);
        }
    }
}
