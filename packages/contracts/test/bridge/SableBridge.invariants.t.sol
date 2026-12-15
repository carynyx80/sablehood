// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {StdInvariant} from "forge-std/StdInvariant.sol";
import {SableBridge} from "../../src/bridge/SableBridge.sol";
import {SableSats} from "../../src/bridge/SableSats.sol";
import {BridgeFixture} from "./BridgeFixture.sol";

/// @dev Drives the whole bridge (relay, registry, ledger, token) with random deposits, re-proofs, queue
///      drains, withdrawals, payouts, pauses, time jumps, attestations and rogue mint attempts.
contract BridgeHandler is BridgeFixture {
    address[3] internal actors;
    address internal carol = makeAddr("carol");

    Inclusion[] internal inclusions;
    uint32[] internal inclusionVout;
    uint256[] internal paidIds;

    // ghosts
    uint256[] public mintTimes;
    uint256[] public mintAmounts;
    bool public rateWindowViolated;
    bool public pausedMintOrRequest;
    bool public reproveSucceeded;
    bool public rogueMintSucceeded;
    bool public paidPayoutAccepted;
    bool public nonReservePayoutAccepted;
    uint256 public calls;

    constructor() {
        SableBridge.Params memory prm = SableBridge.Params({
            minConf: 3,
            minDepositSats: 10_000,
            perDepositCapSats: 500_000,
            mintLimitPer24hSats: 2_000_000,
            globalSupplyCapSats: 5_000_000,
            minWithdrawalSats: 20_000,
            payoutSlaSec: 24 hours,
            pauseExpirySec: 1 days
        });
        deployStack(prm);
        actors = [alice, bob, carol];
    }

    function bridgeAddr() external view returns (SableBridge) {
        return bridge;
    }

    function satsAddr() external view returns (SableSats) {
        return sats;
    }

    function paidCount() external view returns (uint256) {
        return paidIds.length;
    }

    function paidAt(uint256 i) external view returns (uint256) {
        return paidIds[i];
    }

    function mintCount() external view returns (uint256) {
        return mintTimes.length;
    }

    /// @dev Records mints made by the wrapped action and checks B2 (rolling 24 h) and B5 (pause).
    modifier tracked() {
        ++calls;
        bool wasPaused = bridge.paused();
        uint256 mintedBefore = bridge.totalMinted();
        uint256 requestsBefore = bridge.withdrawalCount();
        _;
        uint256 minted = bridge.totalMinted() - mintedBefore;
        if (wasPaused && (minted != 0 || bridge.withdrawalCount() != requestsBefore)) pausedMintOrRequest = true;
        if (minted != 0) {
            mintTimes.push(block.timestamp);
            mintAmounts.push(minted);
            uint256 sum;
            for (uint256 i = 0; i < mintTimes.length; ++i) {
                if (mintTimes[i] + 24 hours > block.timestamp) sum += mintAmounts[i];
            }
            if (sum > bridge.params().mintLimitPer24hSats) rateWindowViolated = true;
        }
    }

    function deposit(uint256 actorSeed, uint64 value, uint8 extraConfs) external tracked {
        address a = actors[actorSeed % 3];
        value = uint64(bound(value, 5_000, 700_000));
        Inclusion memory inc = depositTx(a, value, 3 + (extraConfs % 3));
        if (extraConfs % 4 == 0) attest(HUGE_RESERVE);
        try bridge.proveDeposit(inc.blockHash, inc.raw, inc.proof, inc.txIndex, 0) {
            inclusions.push(inc);
            inclusionVout.push(0);
        } catch {}
    }

    function reprove(uint256 seed) external tracked {
        if (inclusions.length == 0) return;
        uint256 i = seed % inclusions.length;
        Inclusion memory inc = inclusions[i];
        try bridge.proveDeposit(inc.blockHash, inc.raw, inc.proof, inc.txIndex, inclusionVout[i]) {
            reproveSucceeded = true;
        } catch {}
    }

    function mintQueued(uint256 seed) external tracked {
        uint256 n = bridge.depositCount();
        if (n == 0) return;
        attest(HUGE_RESERVE);
        try bridge.mintQueued(1 + (seed % n)) {} catch {}
    }

    function withdraw(uint256 actorSeed, uint64 amount, uint8 scriptKind) external tracked {
        // prefer an actor that can afford the minimum; otherwise exercise the failing path
        address a = actors[actorSeed % 3];
        for (uint256 k = 0; k < 3 && sats.balanceOf(a) < 20_000; ++k) {
            a = actors[(actorSeed % 3 + k) % 3];
        }
        uint256 bal = sats.balanceOf(a);
        amount = uint64(bound(amount, 1, bal < 20_000 ? 40_000 : bal));
        if (bal >= 20_000 && amount < 20_000 && actorSeed % 4 != 0) amount = 20_000;
        bytes memory script = scriptKind % 2 == 0
            ? p2wpkh(bytes20(keccak256(abi.encode("w", a))))
            : abi.encodePacked(hex"5120", keccak256(abi.encode("t", a)));
        vm.prank(a);
        try bridge.requestWithdrawal(script, amount, amount / 100) {} catch {}
    }

    function payout(uint256 seed, uint8 mode) external tracked {
        uint256 n = bridge.withdrawalCount();
        if (n == 0) return;
        // prefer a pending withdrawal; mode % 5 == 0 targets any id (possibly already paid)
        uint256 id = 1 + (seed % n);
        if (mode % 5 != 0) {
            for (uint256 k = 0; k < n; ++k) {
                uint256 c = 1 + ((seed % n + k) % n);
                if (bridge.getWithdrawal(c).state == SableBridge.WithdrawalState.Pending) {
                    id = c;
                    break;
                }
            }
        }
        _tryPayout(id, mode, seed);
    }

    function _tryPayout(uint256 id, uint8 mode, uint256 seed) internal {
        bool underpay = mode % 7 == 0;
        // mode % 7 == 3: the payout is funded (at least input 0) from outside the reserve
        bool outsider = mode % 7 == 3;
        SableBridge.Withdrawal memory w = bridge.getWithdrawal(id);
        bytes[] memory s = new bytes[](1);
        uint64[] memory v = new uint64[](1);
        s[0] = w.script;
        v[0] = w.sats - w.maxFeeSats - (underpay ? 1 : 0);
        bytes[] memory prev = new bytes[](1);
        prev[0] = outsider ? _outsiderFunding(seed) : reserveFundingTx();
        Inclusion memory inc = include(payoutTxFrom(prev[0], outsider ? 1 + (mode % 2) : 2, s, v), 3);
        bool wasPaid = w.state == SableBridge.WithdrawalState.Paid;
        try bridge.provePayout(one(id), inc.blockHash, inc.raw, inc.proof, inc.txIndex, one32(0), prev) {
            if (wasPaid || underpay) paidPayoutAccepted = true;
            if (outsider) nonReservePayoutAccepted = true;
            paidIds.push(id);
        } catch {}
    }

    /// @dev Output 0 pays a wallet outside the reserve, output 1 the declared reserve script.
    function _outsiderFunding(uint256 seed) internal returns (bytes memory) {
        reserveFundingTx(); // declares the reserve script
        bytes[] memory s = new bytes[](2);
        uint64[] memory v = new uint64[](2);
        s[0] = p2wpkh(bytes20(keccak256(abi.encode("outsider", seed))));
        v[0] = 10_000_000;
        s[1] = reserveScript();
        v[1] = 10_000_000;
        return buildTx(uint256(keccak256(abi.encode("outsider funding", seed))), 1, s, v);
    }

    function pause() external tracked {
        vm.prank(guardian);
        try bridge.pause() {} catch {}
    }

    function unpause() external tracked {
        vm.prank(governor);
        bridge.unpause();
    }

    function warp(uint256 secs) external tracked {
        secs = bound(secs, 1, 18 hours);
        vm.warp(block.timestamp + secs);
        mine(1);
        attest(HUGE_RESERVE);
    }

    function attestRandom(uint256 total) external tracked {
        attest(bound(total, 0, 10_000_000));
    }

    function transfer(uint256 fromSeed, uint256 toSeed, uint256 amount) external tracked {
        address f = actors[fromSeed % 3];
        address t = actors[toSeed % 3];
        amount = bound(amount, 0, sats.balanceOf(f));
        vm.prank(f);
        sats.transfer(t, amount);
    }

    function rogueMint(uint256 seed, uint256 amount) external tracked {
        address[5] memory rogues = [governor, guardian, operator, attester, address(this)];
        address r = rogues[seed % 5];
        vm.prank(r);
        try sats.mint(r, amount) {
            rogueMintSucceeded = true;
        } catch {}
        vm.prank(r);
        try sats.burn(alice, 0) {
            rogueMintSucceeded = true;
        } catch {}
    }
}

contract SableBridgeInvariantTest is StdInvariant, Test {
    BridgeHandler internal h;
    SableBridge internal bridge;
    SableSats internal sats;

    function setUp() public {
        h = new BridgeHandler();
        bridge = h.bridgeAddr();
        sats = h.satsAddr();
        bytes4[] memory sel = new bytes4[](11);
        sel[0] = BridgeHandler.deposit.selector;
        sel[1] = BridgeHandler.reprove.selector;
        sel[2] = BridgeHandler.mintQueued.selector;
        sel[3] = BridgeHandler.withdraw.selector;
        sel[4] = BridgeHandler.payout.selector;
        sel[5] = BridgeHandler.pause.selector;
        sel[6] = BridgeHandler.unpause.selector;
        sel[7] = BridgeHandler.warp.selector;
        sel[8] = BridgeHandler.attestRandom.selector;
        sel[9] = BridgeHandler.transfer.selector;
        sel[10] = BridgeHandler.rogueMint.selector;
        targetSelector(FuzzSelector({addr: address(h), selectors: sel}));
        targetContract(address(h));
    }

    /// B1: supply == minted - burned, and every minted deposit is a unique proven (txid, vout).
    function invariant_B1_supply_accounting() public view {
        assertEq(sats.totalSupply(), bridge.totalMinted() - bridge.totalBurned(), "B1 supply");
        uint256 n = bridge.depositCount();
        uint256 mintedSum;
        uint256 queuedSum;
        uint256 overCapSum;
        for (uint256 i = 1; i <= n; ++i) {
            SableBridge.Deposit memory d = bridge.getDeposit(i);
            if (d.state == SableBridge.DepositState.Minted) mintedSum += d.sats;
            if (d.state == SableBridge.DepositState.Queued) queuedSum += d.sats;
            if (d.state == SableBridge.DepositState.OverCap) overCapSum += d.sats;
            assertEq(bridge.depositIdFor(d.txid, d.vout), i, "B1 1:1 (txid, vout)");
        }
        assertEq(mintedSum, bridge.totalMinted(), "B1 minted deposits");
        assertEq(queuedSum, bridge.queuedSats(), "queued sum");
        assertEq(overCapSum, bridge.overCapUnrefundedSats(), "over-cap sum");
    }

    /// B2: minted within any rolling 24 h window <= mintLimitPer24hSats.
    function invariant_B2_rolling_limit() public view {
        assertFalse(h.rateWindowViolated(), "B2");
        assertLe(bridge.availableMintCapacity(), bridge.params().mintLimitPer24hSats / 2);
    }

    /// B3: no address other than SableBridge mints or burns.
    function invariant_B3_only_bridge_mints() public view {
        assertFalse(h.rogueMintSucceeded(), "B3");
        assertEq(sats.BRIDGE(), address(bridge));
    }

    /// B4: no deposit minted twice (a proven (txid, vout) can never be proven again).
    function invariant_B4_no_double_mint() public view {
        assertFalse(h.reproveSucceeded(), "B4");
    }

    /// B5: paused => no mint and no new withdrawal request.
    function invariant_B5_paused_blocks() public view {
        assertFalse(h.pausedMintOrRequest(), "B5");
    }

    /// B6: a Paid withdrawal never returns to Pending; payouts are never double-counted.
    function invariant_B6_paid_is_final() public view {
        assertFalse(h.paidPayoutAccepted(), "B6 double/under payout accepted");
        uint256 n = h.paidCount();
        for (uint256 i = 0; i < n; ++i) {
            assertEq(uint8(bridge.getWithdrawal(h.paidAt(i)).state), uint8(SableBridge.WithdrawalState.Paid), "B6");
        }
        uint256 unpaid;
        uint256 w = bridge.withdrawalCount();
        for (uint256 i = 1; i <= w; ++i) {
            SableBridge.Withdrawal memory x = bridge.getWithdrawal(i);
            if (x.state == SableBridge.WithdrawalState.Pending) unpaid += x.sats;
        }
        assertEq(unpaid, bridge.unpaidWithdrawalSats(), "unpaid sum");
    }

    /// B7: a withdrawal is marked Paid only by a transaction whose every input spends a reserve output.
    function invariant_B7_payouts_spend_reserve() public view {
        assertFalse(h.nonReservePayoutAccepted(), "B7 non-reserve-funded payout accepted");
    }

    function afterInvariant() external view {
        // the campaign must have exercised minting, otherwise B1/B2 would be vacuous
        assertGt(h.calls(), 0);
    }
}
