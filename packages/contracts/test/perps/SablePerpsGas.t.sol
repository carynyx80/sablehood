// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {SablePerpsBase} from "./SablePerpsBase.sol";
import {PqTestBase} from "../core/utils/PqTestBase.sol";
import {SablePerps} from "../../src/perps/SablePerps.sol";

/// forge >= 1.0 cheatcode (not yet in the vendored forge-std Vm interface): marks an account's storage cold.
interface ICoolCheat {
    function cool(address target) external;
}

/// @notice Local execution gas of SablePerps' hot paths: executeOrder (open / increase / close / cancel, inverse and
///         linear), liquidate, depositCollateral, requestOrder and withdrawCollateral (wallet-only and with a real
///         WOTS+ signature from the TypeScript signer via ffi).
/// @dev gasleft() delta around one external call inside a forge test, with `vm.cool` on every contract the call
///      touches first, so storage and accounts start cold as in a fresh transaction. Excludes the 21,000 intrinsic
///      gas, calldata gas and Arbitrum's L1 data component (V25/V26 are testnet measurements).
///      Writes docs/measurements/perps-contract.json only with WRITE_MEASUREMENTS=1 (and then needs ffi:
///      `WRITE_MEASUREMENTS=1 FOUNDRY_PROFILE=ffi forge test --offline --match-contract SablePerpsGasTest`).
contract SablePerpsGasTest is SablePerpsBase, PqTestBase {
    string internal constant OUT = "../../docs/measurements/perps-contract.json";
    string internal constant K = "perps-contract";
    SablePerps.OrderKind internal constant INC = SablePerps.OrderKind.MarketIncrease;
    SablePerps.OrderKind internal constant DEC = SablePerps.OrderKind.MarketDecrease;

    string internal j;

    function _cool() internal {
        address[13] memory a = [
            address(perps),
            address(calc),
            address(pool),
            address(oracle),
            address(rc),
            address(sats),
            address(fc),
            address(btcFeed),
            address(btcFeed2),
            address(stkFeed),
            address(stkFeed2),
            address(seq),
            address(uiToken)
        ];
        for (uint256 i = 0; i < a.length; i++) {
            ICoolCheat(address(vm)).cool(a[i]);
        }
    }

    function _measure(string memory key, address who, bytes memory data) internal returns (uint256 used) {
        _cool();
        vm.prank(who);
        uint256 g = gasleft();
        (bool ok, bytes memory ret) = address(perps).call(data);
        used = g - gasleft();
        if (!ok) {
            assembly {
                revert(add(ret, 32), mload(ret))
            }
        }
        j = vm.serializeUint(K, key, used);
    }

    function _req(address who, uint256 m, bool isLong, uint256 size, uint256 coll, SablePerps.OrderKind kind)
        internal
        returns (uint256 id)
    {
        id = _request(who, m, isLong, size, coll, _any(isLong, kind), kind);
        _step(1);
    }

    function test_gas_perpsContract() public {
        bool ffi = _ffiAvailable();
        bool write = vm.envOr("WRITE_MEASUREMENTS", false);
        if (write) require(ffi, "WRITE_MEASUREMENTS needs FOUNDRY_PROFILE=ffi (WOTS+ withdraw)");

        // markets initialised by an earlier trade (the first-ever accrual is a one-off)
        _open(carol, BTC, false, 5_000e18, 1e6);
        _open(carol, NVDA, false, 5e18, 1e6);

        uint256 g = _measure("depositCollateral", alice, abi.encodeCall(SablePerps.depositCollateral, (5e6)));
        assertLt(g, 80_000);
        uint256 first = perps.nextOrderId();
        g = _measure(
            "requestOrder.marketIncrease",
            alice,
            abi.encodeCall(SablePerps.requestOrder, (BTC, true, 10_000e18, 1e6, type(uint256).max, MIN_FEE, INC))
        );
        assertLt(g, 320_000);
        _step(1);
        g = _measure("executeOrder.open.inverse", keeper, abi.encodeCall(SablePerps.executeOrder, (first)));
        assertLt(g, 950_000);

        uint256 id = _req(alice, BTC, true, 10_000e18, 1e6, INC);
        g = _measure("executeOrder.increase.inverse", keeper, abi.encodeCall(SablePerps.executeOrder, (id)));
        assertLt(g, 520_000);

        _deposit(bob, 2e6 + MIN_FEE);
        id = _req(bob, NVDA, true, 10e18, 2e6, INC);
        g = _measure("executeOrder.open.linear.withMultiplier", keeper, abi.encodeCall(SablePerps.executeOrder, (id)));
        assertLt(g, 1_000_000);

        _deposit(alice, MIN_FEE);
        id = _request(alice, BTC, true, 5_000e18, 0, type(uint256).max, DEC); // acceptable: never below max
        _step(1);
        g = _measure(
            "executeOrder.cancel.priceOutsideAcceptable", keeper, abi.encodeCall(SablePerps.executeOrder, (id))
        );
        assertLt(g, 280_000);

        _setBtc(105_000e8);
        _deposit(alice, MIN_FEE);
        id = _req(alice, BTC, true, 5_000e18, 0, DEC);
        g = _measure("executeOrder.decrease.partial.profit", keeper, abi.encodeCall(SablePerps.executeOrder, (id)));
        assertLt(g, 500_000);

        _deposit(alice, MIN_FEE);
        id = _req(alice, BTC, true, 15_000e18, 0, DEC);
        g = _measure("executeOrder.close.full.profit", keeper, abi.encodeCall(SablePerps.executeOrder, (id)));
        assertLt(g, 490_000);

        // liquidation of a 10x long after a 9% fall (pays the liquidator, rest to the pool)
        _open(alice, BTC, true, 10_000e18, 1e6);
        _setBtc(96_000e8);
        g = _measure("liquidate.inverse", liquidator, abi.encodeCall(SablePerps.liquidate, (alice, BTC)));
        assertLt(g, 400_000);

        g = _measure(
            "withdrawCollateral.walletOnly",
            alice,
            abi.encodeWithSignature("withdrawCollateral(address,uint256)", alice, perps.freeCollateral(alice) / 2)
        );
        assertLt(g, 60_000);

        if (ffi) {
            bytes32 root = _treeRoot(MASTER_A, address(perps), 0);
            vm.prank(bob);
            perps.setRoot(root);
            _deposit(bob, 1e6);
            bytes32 d = views.marginWithdrawDigest(bob, address(sats), bob, 1e6, 7);
            (, bytes memory sig) = _wots(MASTER_A, address(perps), 0, 7, d);
            g = _measure(
                "withdrawCollateral.wotsPlus",
                bob,
                abi.encodeWithSignature("withdrawCollateral(address,uint256,uint32,bytes)", bob, 1e6, uint32(7), sig)
            );
            assertLt(g, 250_000);
            emit log_named_uint("withdrawCollateral with WOTS+", g);
        }

        if (write) {
            string memory meta = "meta";
            vm.serializeString(
                meta,
                "measures",
                "local EVM execution gas of one external call (gasleft() delta in a forge test, vm.cool on every touched contract first, so cold like a fresh transaction); excludes 21000 intrinsic, calldata and Arbitrum L1 data gas"
            );
            vm.serializeString(
                meta, "toolchain", "forge 1.5.1, solc 0.8.26, optimizer 10000 runs, via_ir false, evm cancun"
            );
            vm.serializeString(meta, "feeds", "test-only mock aggregators (no real feed addresses)");
            string memory m =
                vm.serializeString(meta, "producedBy", "packages/contracts/test/perps/SablePerpsGas.t.sol");
            string memory root_ = "root";
            vm.serializeString(root_, "meta", m);
            string memory out = vm.serializeString(root_, "gas", j);
            vm.writeJson(out, OUT);
        }
    }
}
