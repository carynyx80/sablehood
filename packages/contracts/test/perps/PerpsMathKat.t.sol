// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {PerpsMath} from "../../src/perps/PerpsMath.sol";
import {PerpsMathHarness} from "./harness/PerpsMathHarness.sol";

/// @notice Replays every case of kat/perps.json through PerpsMath and requires exact integer equality.
contract PerpsMathKatTest is Test {
    PerpsMathHarness internal h;
    string[] internal a;

    function setUp() public {
        h = new PerpsMathHarness();
    }

    function u(uint256 i) internal view returns (uint256) {
        return vm.parseUint(a[i]);
    }

    function s(uint256 i) internal view returns (int256) {
        return vm.parseInt(a[i]);
    }

    function b(uint256 i) internal view returns (bool) {
        bytes32 v = keccak256(bytes(a[i]));
        if (v == keccak256("1")) return true;
        require(v == keccak256("0"), "bad bool");
        return false;
    }

    function us(uint256 x) internal pure returns (string memory) {
        return vm.toString(x);
    }

    function is_(int256 x) internal pure returns (string memory) {
        return vm.toString(x);
    }

    function bs(bool x) internal pure returns (string memory) {
        return x ? "1" : "0";
    }

    function one(string memory x) internal pure returns (string[] memory r) {
        r = new string[](1);
        r[0] = x;
    }

    function run(string memory fn) internal view returns (string[] memory r) {
        bytes32 f = keccak256(bytes(fn));
        if (f == keccak256("linearPnl")) return one(is_(h.linearPnl(b(0), u(1), u(2), u(3))));
        if (f == keccak256("inversePnl")) return one(is_(h.inversePnl(b(0), u(1), u(2), u(3))));
        if (f == keccak256("linearNotional")) return one(us(h.linearNotional(u(0), u(1))));
        if (f == keccak256("inverseNotional")) return one(us(h.inverseNotional(u(0), u(1))));
        if (f == keccak256("tradeFee")) return one(us(h.tradeFee(u(0), u(1))));
        if (f == keccak256("skewFee")) {
            PerpsMath.SkewFee memory x = h.skewFee(u(0), u(1), u(2), s(3), s(4), u(5));
            r = new string[](4);
            (r[0], r[1], r[2], r[3]) = (us(x.fee), us(x.baseFee), us(x.skewCharge), us(x.skewDiscount));
            return r;
        }
        if (f == keccak256("feeSplit")) {
            (uint256 lp, uint256 ins, uint256 prot) = h.feeSplit(u(0));
            r = new string[](3);
            (r[0], r[1], r[2]) = (us(lp), us(ins), us(prot));
            return r;
        }
        if (f == keccak256("fundingRate")) return one(is_(h.fundingRate(u(0), u(1), s(2), u(3))));
        if (f == keccak256("fundingIndexDelta")) return one(is_(h.fundingIndexDelta(b(0), s(1), u(2), u(3))));
        if (f == keccak256("fundingOwed")) return one(is_(h.fundingOwed(b(0), u(1), s(2))));
        if (f == keccak256("fundingAccrual")) {
            (int256 rate, int256 d, int256 owed) =
                h.fundingAccrual(b(0), u(1), u(2), s(3), u(4), u(5), u(6), b(7), u(8));
            r = new string[](3);
            (r[0], r[1], r[2]) = (is_(rate), is_(d), is_(owed));
            return r;
        }
        if (f == keccak256("borrowRate")) return one(us(h.borrowRate(u(0), u(1), u(2))));
        if (f == keccak256("borrowIndexDelta")) return one(us(h.borrowIndexDelta(b(0), u(1), u(2), u(3))));
        if (f == keccak256("borrowOwed")) return one(us(h.borrowOwed(u(0), u(1))));
        if (f == keccak256("equity")) return one(is_(h.equity(u(0), s(1), s(2), u(3), u(4))));
        if (f == keccak256("maintenanceMargin")) return one(us(h.maintenanceMargin(u(0), u(1))));
        if (f == keccak256("isLiquidatable")) return one(bs(h.isLiquidatable(s(0), u(1), u(2))));
        if (f == keccak256("liquidationSplit")) {
            PerpsMath.LiquidationSplit memory x = h.liquidationSplit(u(0), s(1), s(2), u(3), u(4), u(5), u(6));
            r = new string[](5);
            (r[0], r[1], r[2], r[3], r[4]) =
            (is_(x.available), us(x.feePaid), us(x.liquidatorReward), us(x.toPool), us(x.badDebt));
            return r;
        }
        if (f == keccak256("positionHealth")) {
            PerpsMath.PositionHealth memory x =
                h.positionHealth(b(0), b(1), u(2), u(3), u(4), u(5), s(6), u(7), u(8), u(9));
            r = new string[](6);
            (r[0], r[1], r[2], r[3], r[4], r[5]) =
            (is_(x.pnl), us(x.notional), us(x.closeFee), is_(x.equity), us(x.maintenance), bs(x.liquidatable));
            return r;
        }
        if (f == keccak256("liquidationPrice")) {
            return one(us(h.liquidationPrice(b(0), b(1), u(2), u(3), s(4), u(5), u(6))));
        }
        if (f == keccak256("maxPayoutReserve")) return one(us(h.maxPayoutReserve(u(0), u(1))));
        if (f == keccak256("cappedPnl")) return one(is_(h.cappedPnl(s(0), u(1))));
        if (f == keccak256("withinLeverage")) return one(bs(h.withinLeverage(u(0), u(1), u(2))));
        if (f == keccak256("withinUtilisation")) return one(bs(h.withinUtilisation(u(0), u(1), u(2))));
        if (f == keccak256("linearEntryAcc")) return one(us(h.linearEntryAcc(u(0), u(1))));
        if (f == keccak256("inverseEntryAcc")) return one(us(h.inverseEntryAcc(b(0), u(1), u(2))));
        if (f == keccak256("sidePnl")) return one(is_(h.sidePnl(b(0), b(1), u(2), u(3), u(4))));
        if (f == keccak256("cappedSidePnl")) return one(is_(h.cappedSidePnl(s(0), u(1), u(2))));
        revert(string.concat("unknown fn ", fn));
    }

    function test_kat_allCasesMatchExactly() public {
        // Keep the JSON in memory (not storage): every cheatcode call then only copies memory.
        string memory j = vm.readFile("../../kat/perps.json");
        uint256 count = vm.parseJsonUint(j, ".count");
        assertGe(count, 300, "at least 300 KAT cases");
        for (uint256 i = 0; i < count; i++) {
            string memory p = string.concat(".cases[", vm.toString(i), "]");
            string memory fn = vm.parseJsonString(j, string.concat(p, ".fn"));
            a = vm.parseJsonStringArray(j, string.concat(p, ".args"));
            string[] memory want = vm.parseJsonStringArray(j, string.concat(p, ".out"));
            string[] memory got = run(fn);
            assertEq(got.length, want.length, string.concat("arity #", vm.toString(i), " ", fn));
            for (uint256 k = 0; k < want.length; k++) {
                assertEq(
                    got[k], want[k], string.concat("case #", vm.toString(i), " ", fn, " out[", vm.toString(k), "]")
                );
            }
        }
    }

    function test_reverts_onBadDomain() public {
        vm.expectRevert(PerpsMath.PerpsMathZeroPrice.selector);
        h.inverseNotional(1, 0);
        vm.expectRevert(PerpsMath.PerpsMathZeroPrice.selector);
        h.inversePnl(true, 1, 0, 1);
        vm.expectRevert(PerpsMath.PerpsMathZeroSkewScale.selector);
        h.fundingRate(1, 1, 1, 0);
        vm.expectRevert(PerpsMath.PerpsMathZeroSkewScale.selector);
        h.skewFee(1, 1, 1, 0, 1, 0);
        vm.expectRevert(PerpsMath.PerpsMathMarginTooHigh.selector);
        h.liquidationPrice(false, true, 1, 1, 0, 5000, 5000);
        vm.expectRevert(PerpsMath.PerpsMathZeroSize.selector);
        h.liquidationPrice(false, true, 0, 1, 0, 6, 100);
        vm.expectRevert(PerpsMath.PerpsMathZeroPrice.selector);
        h.liquidationPrice(false, true, 1, 0, 0, 6, 100);
        vm.expectRevert(PerpsMath.PerpsMathZeroPrice.selector);
        h.sidePnl(false, true, 1, 1, 0);
        vm.expectRevert(PerpsMath.PerpsMathZeroPrice.selector);
        h.inverseEntryAcc(true, 1, 0);
        vm.expectRevert(PerpsMath.PerpsMathZeroPrice.selector);
        h.fundingIndexDelta(true, 1, 1, 0);
        vm.expectRevert(PerpsMath.PerpsMathZeroPrice.selector);
        h.borrowIndexDelta(true, 1, 1, 0);
    }

    /// Fuzz: payers round up, receivers round down, so funding never creates sats (P5 dust to pool).
    function testFuzz_fundingNeverCreatesSats(uint96 longSize, uint96 shortSize, int80 delta) public view {
        int256 paidByLongs = h.fundingOwed(true, longSize, delta);
        int256 paidByShorts = h.fundingOwed(false, shortSize, delta);
        // Real-valued pool share is (L - S) * delta / 1e36; rounded flows must never be below its floor.
        int256 exactNum = (int256(uint256(longSize)) - int256(uint256(shortSize))) * int256(delta);
        int256 floorShare = exactNum >= 0 ? exactNum / 1e36 : -((-exactNum + 1e36 - 1) / 1e36);
        assertGe(paidByLongs + paidByShorts, floorShare);
    }

    /// Fuzz: skew fee never negative and liquidation split conserves value.
    function testFuzz_skewFeeAndSplit(uint64 n, uint8 fb, uint8 cap, int96 s0, int96 s1, uint96 sc, int64 p)
        public
        view
    {
        sc = uint96(bound(sc, 1, type(uint96).max));
        PerpsMath.SkewFee memory x = h.skewFee(n, fb % 101, cap % 101, s0, s1, sc);
        assertEq(x.fee + x.skewDiscount >= x.baseFee + x.skewCharge ? true : x.fee == 0, true);
        PerpsMath.LiquidationSplit memory y = h.liquidationSplit(1e9, p, 0, 0, 1e5, 1e10, 50);
        uint256 pos = y.available > 0 ? uint256(y.available) : 0;
        assertEq(y.feePaid + y.liquidatorReward + y.toPool, pos);
    }
}
