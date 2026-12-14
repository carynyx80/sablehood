// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {BtcHeaderRelay} from "../../src/bridge/BtcHeaderRelay.sol";
import {DepositRegistry} from "../../src/bridge/DepositRegistry.sol";
import {IBtcHeaderRelay, IDepositRegistry, IReserveLedger, ISableSats} from "../../src/bridge/IBtcBridge.sol";
import {ReserveLedger} from "../../src/bridge/ReserveLedger.sol";
import {SableBridge} from "../../src/bridge/SableBridge.sol";
import {SableSats} from "../../src/bridge/SableSats.sol";
import {BtcLib} from "../../src/bridge/BtcLib.sol";
import {BtcTestBase} from "./BtcTestBase.sol";

/// @dev Full stage-2 deployment on a SIGNET_MODE relay fed with synthetic regtest-difficulty blocks.
abstract contract BridgeFixture is BtcTestBase {
    address internal governor = makeAddr("governor");
    address internal operator = makeAddr("operator");
    address internal attester = makeAddr("attester");
    address internal guardian = makeAddr("guardian");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");

    BtcChain internal chainS;
    DepositRegistry internal registry;
    SableSats internal sats;
    ReserveLedger internal ledger;
    SableBridge internal bridge;

    uint256 internal constant HUGE_RESERVE = 2_100_000_000_000_000;

    function defaultParams() internal pure returns (SableBridge.Params memory) {
        return SableBridge.Params({
            minConf: 6,
            minDepositSats: 10_000,
            perDepositCapSats: 10_000_000,
            mintLimitPer24hSats: 200_000_000,
            globalSupplyCapSats: 1_000_000_000,
            minWithdrawalSats: 20_000,
            payoutSlaSec: 24 hours,
            pauseExpirySec: 14 days
        });
    }

    function deployStack(SableBridge.Params memory params) internal {
        vm.warp(1_750_000_000);
        BtcChain memory c = newRegtestChain(1_700_000_000);
        addEmptyBlocks(c, 10);
        chainS = c;
        registry = new DepositRegistry(governor, operator);
        uint256 nonce = vm.getNonce(address(this));
        address predictedSats = vm.computeCreateAddress(address(this), nonce + 1);
        address predictedBridge = vm.computeCreateAddress(address(this), nonce + 2);
        ledger = new ReserveLedger(
            IBtcHeaderRelay(address(c.relay)), ISableSats(predictedSats), predictedBridge, governor, attester, 2 hours
        );
        sats = new SableSats("Sable Sats", "sbSATS", predictedBridge);
        address[] memory guardians = new address[](1);
        guardians[0] = guardian;
        bridge = new SableBridge(
            IBtcHeaderRelay(address(c.relay)),
            IDepositRegistry(address(registry)),
            ISableSats(address(sats)),
            IReserveLedger(address(ledger)),
            governor,
            guardians,
            params
        );
        assertEq(address(bridge), predictedBridge);
        attest(HUGE_RESERVE);
    }

    function relay() internal view returns (BtcHeaderRelay) {
        return chainS.relay;
    }

    /// @dev Attest `total` sats at a best-chain block with exactly minConf confirmations.
    function attest(uint256 total) internal {
        BtcHeaderRelay r = chainS.relay;
        uint256 h = r.bestHeight() + 1 - bridge.minConf();
        bytes32 bh = r.blockHashAt(h);
        vm.prank(attester);
        ledger.attest(h, bh, total, keccak256(abi.encode("utxos", h, total)));
    }

    function scriptHashFor(address account) internal pure returns (bytes32) {
        return sha256(abi.encode("witness script for", account));
    }

    /// @dev requestAddress + operator registration for `account`; returns the scriptHash.
    function register(address account) internal returns (bytes32 sh) {
        (bool requested, uint32 idx, bytes32 existing) = registry.depositInfo(account);
        if (requested && existing != bytes32(0)) return existing;
        if (!requested) {
            vm.prank(account);
            idx = registry.requestAddress();
        }
        sh = scriptHashFor(account);
        vm.prank(operator);
        registry.registerScript(account, idx, sh);
    }

    function include(bytes memory raw, uint256 confs) internal returns (Inclusion memory inc) {
        BtcChain memory c = chainS;
        inc = includeTx(c, raw, 4, 2, confs);
        chainS = c;
    }

    function mine(uint256 n) internal {
        BtcChain memory c = chainS;
        addEmptyBlocks(c, n);
        chainS = c;
    }

    uint256 internal saltCounter;

    /// @dev Bitcoin deposit of `value` to `account`'s registered script, confirmed `confs` times.
    function depositTx(address account, uint64 value, uint256 confs) internal returns (Inclusion memory) {
        bytes32 sh = register(account);
        return include(oneOutputTx(++saltCounter, p2wsh(sh), value), confs);
    }

    function prove(Inclusion memory inc, uint32 vout) internal returns (uint256) {
        return bridge.proveDeposit(inc.blockHash, inc.raw, inc.proof, inc.txIndex, vout);
    }

    function depositAndProve(address account, uint64 value) internal returns (uint256 id) {
        Inclusion memory inc = depositTx(account, value, bridge.minConf());
        attest(HUGE_RESERVE);
        id = prove(inc, 0);
    }

    /// @dev Declared custodian reserve script (change / consolidation), P2WSH.
    function reserveScript() internal pure returns (bytes memory) {
        return p2wsh(sha256("test custodian reserve witness script"));
    }

    bytes internal reserveFunding;

    /// @dev A transaction funding the reserve: output 0 to the declared reserve script (declared on first
    ///      use), output 1 to alice's registered deposit script. Payout txs spend both outputs. Built once
    ///      and cached, so `reservePrev()` makes no external calls (safe right after vm.expectRevert).
    function reserveFundingTx() internal returns (bytes memory) {
        if (reserveFunding.length != 0) return reserveFunding;
        bytes memory rs = reserveScript();
        if (!ledger.isReserveScript(keccak256(rs))) {
            vm.prank(governor);
            ledger.addReserveScript(rs, "wsh(test custodian reserve)");
        }
        bytes[] memory s = new bytes[](2);
        uint64[] memory v = new uint64[](2);
        s[0] = rs;
        v[0] = 1_000_000_000;
        s[1] = p2wsh(register(alice));
        v[1] = 1_000_000_000;
        reserveFunding = buildTx(0xF00D, 1, s, v);
        return reserveFunding;
    }

    /// @dev `prevTxs` argument for payouts built by `payoutTx` (call after building one).
    function reservePrev() internal view returns (bytes[] memory p) {
        p = new bytes[](1);
        p[0] = reserveFunding;
    }

    /// @dev A custodian payout tx paying `scripts[i]` `values[i]`, spending both reserve funding outputs.
    function payoutTx(bytes[] memory scripts, uint64[] memory values) internal returns (bytes memory) {
        return payoutTxFrom(reserveFundingTx(), 2, scripts, values);
    }

    /// @dev A payout-shaped tx spending outputs 0..nIn-1 of `fund`.
    function payoutTxFrom(bytes memory fund, uint256 nIn, bytes[] memory scripts, uint64[] memory values)
        internal
        returns (bytes memory)
    {
        uint32[] memory vs = new uint32[](nIn);
        for (uint256 i = 0; i < nIn; ++i) {
            // casting to uint32 is safe: test transactions have a handful of inputs
            // forge-lint: disable-next-line(unsafe-typecast)
            vs[i] = uint32(i);
        }
        // casting to uint32 is safe: the salt counter stays far below 2^32 in tests
        // forge-lint: disable-next-line(unsafe-typecast)
        return spendTx(uint32(++saltCounter + 1_000_000), BtcLib.hash256(fund), vs, scripts, values);
    }

    function one(uint256 x) internal pure returns (uint256[] memory a) {
        a = new uint256[](1);
        a[0] = x;
    }

    function one32(uint32 x) internal pure returns (uint32[] memory a) {
        a = new uint32[](1);
        a[0] = x;
    }
}
