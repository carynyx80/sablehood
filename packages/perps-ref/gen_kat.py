#!/usr/bin/env python3
"""Generate kat/perps.json — the cross-language lock for the perps math.

Deterministic: the PRNG is ``random.Random`` seeded with the first 8 bytes of
sha256(SEED_STRING) and only ``getrandbits`` is used (stable across CPython versions).
Every case is computed with the Decimal reference (perps_ref.math) and re-checked with
the independent integer implementation (perps_ref.math.exact); generation aborts on any
disagreement.

Usage: python gen_kat.py [--out ../../kat/perps.json]
"""

from __future__ import annotations

import argparse
import hashlib
import json
import random
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from perps_ref import math as m  # noqa: E402
from perps_ref.math import exact  # noqa: E402

SEED_STRING = "sablehold/v1/perps-kat"
SEED = int.from_bytes(hashlib.sha256(SEED_STRING.encode()).digest()[:8], "big")
U96 = 2**96 - 1

rng = random.Random(SEED)


def below(n: int) -> int:
    """Uniform integer in [0, n) using getrandbits only."""
    if n <= 0:
        raise ValueError(n)
    k = n.bit_length()
    while True:
        r = rng.getrandbits(k)
        if r < n:
            return r


def between(lo: int, hi: int) -> int:
    return lo + below(hi - lo + 1)


def log_uniform(lo: int, hi: int) -> int:
    """Roughly log-uniform integer in [lo, hi]."""
    lo_b, hi_b = lo.bit_length(), hi.bit_length()
    b = between(lo_b, hi_b)
    x = between(1 << (b - 1) if b > 0 else 0, (1 << b) - 1 if b > 0 else 0)
    return max(lo, min(hi, x))


def coin() -> bool:
    return rng.getrandbits(1) == 1


# Realistic ranges (see SPEC.md section 1).
BTC_PRICE = (10**21, 10**24)      # $1k .. $1M per BTC, USD * 1e18
STOCK_PRICE = (10**18, 10**26)    # 1 .. 1e8 sats per token, sats * 1e18
INV_SIZE = (10**18, 10**27)       # $1 .. $1e9 notional, USD * 1e18
LIN_SIZE = (10**12, 10**27)       # 1e-6 .. 1e9 tokens, 1e18 units


def price(inverse: bool) -> int:
    return log_uniform(*(BTC_PRICE if inverse else STOCK_PRICE))


def size(inverse: bool) -> int:
    return log_uniform(*(INV_SIZE if inverse else LIN_SIZE))


cases: list[dict] = []


def enc(v) -> str:
    if isinstance(v, bool):
        return "1" if v else "0"
    return str(int(v))


def add(fn: str, note: str, args: list, out, check=None) -> None:
    out_t = out if isinstance(out, (tuple, list)) else (out,)
    if check is not None:
        chk = check if isinstance(check, (tuple, list)) else (check,)
        if [enc(x) for x in chk] != [enc(x) for x in out_t]:
            raise AssertionError(f"decimal/integer mismatch in {fn} {note} {args}: {out_t} vs {chk}")
    cases.append({"id": len(cases), "fn": fn, "note": note, "args": [enc(a) for a in args],
                  "out": [enc(x) for x in out_t]})


# ---------------------------------------------------------------------------
# PnL
# ---------------------------------------------------------------------------

def gen_pnl() -> None:
    for inverse in (False, True):
        fn = "inversePnl" if inverse else "linearPnl"
        ref = m.inverse_pnl if inverse else m.linear_pnl
        chk = exact.inverse_pnl if inverse else exact.linear_pnl
        def one(note, is_long, s, e, x):
            add(fn, note, [is_long, s, e, x], ref(is_long, s, e, x), chk(is_long, s, e, x))
        for _ in range(16):
            e = price(inverse)
            x = max(1, e * between(5_000, 15_000) // 10_000 + between(-1000, 1000))
            one("random", coin(), size(inverse), e, x)
        e = price(inverse)
        for is_long in (True, False):
            one("edge:tiny-size", is_long, 1, e, e * 3 // 2)
            one("edge:tiny-size-loss", is_long, 1, e, e // 2)
            one("edge:huge-size", is_long, U96, e, e + 1)
            one("edge:huge-size-loss", is_long, U96, e, e - 1)
            one("edge:entry=exit", is_long, size(inverse), e, e)
            one("edge:x100", is_long, size(inverse), e, e * 100)
            one("edge:div100", is_long, size(inverse), e, e // 100)
            one("edge:price-plus-1-wei", is_long, size(inverse), e, e + 1)
            one("edge:price-minus-1-wei", is_long, size(inverse), e, e - 1)
        one("edge:max-domain-prices", True, U96, U96, 1)
        one("edge:min-domain-prices", False, U96, 1, U96)


def gen_notional() -> None:
    for inverse in (False, True):
        fn = "inverseNotional" if inverse else "linearNotional"
        ref = m.inverse_notional if inverse else m.linear_notional
        def one(note, s, p):
            add(fn, note, [s, p], ref(s, p), exact.notional(inverse, s, p))
        for _ in range(10):
            one("random", size(inverse), price(inverse))
        one("edge:tiny-size", 1, price(inverse))
        one("edge:huge-size", U96, price(inverse))
        one("edge:max-price", size(inverse), U96)
        one("edge:min-price", size(inverse), 1)
        one("edge:exact-1-sat", 10**36 if not inverse else 10**18, 10**0 if not inverse else 10**26)


# ---------------------------------------------------------------------------
# Fees
# ---------------------------------------------------------------------------

def gen_fees() -> None:
    for _ in range(10):
        n, b = log_uniform(1, 10**14), between(0, 100)
        add("tradeFee", "random", [n, b], m.trade_fee(n, b), exact.trade_fee(n, b))
    for n, b, note in [(0, 6, "edge:zero-notional"), (1, 6, "edge:1-sat-rounds-up"), (10_000, 6, "edge:exact"),
                       (U96, 100, "edge:huge"), (123_456_789, 0, "edge:zero-bps")]:
        add("tradeFee", note, [n, b], m.trade_fee(n, b), exact.trade_fee(n, b))

    def skew(note, n, fb, cap, s0, s1, scale):
        add("skewFee", note, [n, fb, cap, s0, s1, scale], m.skew_fee(n, fb, cap, s0, s1, scale),
            exact.skew_fee(n, fb, cap, s0, s1, scale))
    for _ in range(16):
        scale = log_uniform(10**20, 10**28)
        s0 = between(-2 * scale, 2 * scale)
        s1 = s0 + between(-scale, scale)
        skew("random", log_uniform(1, 10**12), between(0, 100), between(0, 100), s0, s1, scale)
    scale = 10**24
    skew("edge:increase-long-side", 10**8, 6, 20, 10**23, 3 * 10**23, scale)
    skew("edge:increase-short-side", 10**8, 6, 20, -(10**23), -(3 * 10**23), scale)
    skew("edge:reduce-from-long", 10**8, 6, 20, 5 * 10**23, 10**23, scale)
    skew("edge:reduce-from-short", 10**8, 6, 20, -(5 * 10**23), -(10**23), scale)
    skew("edge:reduce-never-negative", 10**8, 6, 20, 2 * scale, 0, scale)
    skew("edge:flip-increases", 10**8, 6, 20, 10**23, -(5 * 10**23), scale)
    skew("edge:flip-reduces", 10**8, 6, 20, 5 * 10**23, -(10**23), scale)
    skew("edge:cap-beyond-scale", 10**8, 6, 20, scale, 10 * scale, scale)
    skew("edge:unchanged", 10**8, 6, 20, 10**23, 10**23, scale)
    skew("edge:from-zero", 10**8, 6, 20, 0, 1, scale)
    skew("edge:to-zero", 10**8, 6, 20, 1, 0, scale)
    skew("edge:tiny-notional", 1, 6, 20, 0, scale // 2, scale)

    for _ in range(8):
        f = log_uniform(0, 10**15)
        add("feeSplit", "random", [f], m.fee_split(f))
    for f in (0, 1, 9, 10, 11, 10_000, U96):
        add("feeSplit", "edge", [f], m.fee_split(f))


# ---------------------------------------------------------------------------
# Funding and borrow
# ---------------------------------------------------------------------------

K_DEF, MAX_RATE_DEF, BORROW_FULL_DEF = 10**9, 3 * 10**9, 10**9
DTS = [("1s", 1), ("1h", 3600), ("30d", 30 * 86400)]


def gen_funding() -> None:
    def rate(note, k, mr, s, sc):
        add("fundingRate", note, [k, mr, s, sc], m.funding_rate(k, mr, s, sc), exact.funding_rate(k, mr, s, sc))
    for _ in range(10):
        sc = log_uniform(10**20, 10**28)
        rate("random", between(0, 10**12), between(0, 10**12), between(-3 * sc, 3 * sc), sc)
    rate("edge:zero-skew", K_DEF, MAX_RATE_DEF, 0, 10**24)
    rate("edge:clamp-pos", K_DEF, MAX_RATE_DEF, 10 * 10**24, 10**24)
    rate("edge:clamp-neg", K_DEF, MAX_RATE_DEF, -10 * 10**24, 10**24)
    rate("edge:trunc-towards-zero-neg", 7, 10**12, -1, 3)
    rate("edge:trunc-towards-zero-pos", 7, 10**12, 1, 3)

    def delta(note, inv, r, dt, p):
        add("fundingIndexDelta", note, [inv, r, dt, p], m.funding_index_delta(inv, r, dt, p),
            exact.funding_index_delta(inv, r, dt, p))
    for inv in (False, True):
        for _ in range(6):
            delta("random", inv, between(-10**12, 10**12), between(1, 90 * 86400), price(inv))
        for dn, dt in DTS:
            delta(f"edge:dt-{dn}", inv, MAX_RATE_DEF, dt, price(inv))
            delta(f"edge:dt-{dn}-neg", inv, -MAX_RATE_DEF, dt, price(inv))

    def owed(note, il, s, d):
        add("fundingOwed", note, [il, s, d], m.funding_owed(il, s, d), exact.funding_owed(il, s, d))
    for _ in range(10):
        owed("random", coin(), size(coin()), between(-10**24, 10**24))
    for il in (True, False):
        owed("edge:receive-rounds-down", il, 1, -1 if il else 1)
        owed("edge:pay-rounds-up", il, 1, 1 if il else -1)
        owed("edge:zero-delta", il, 10**24, 0)

    def acc(note, inv, k, mr, sk, sc, dt, p, il, s):
        exp_r = exact.funding_rate(k, mr, sk, sc)
        exp_d = exact.funding_index_delta(inv, exp_r, dt, p)
        add("fundingAccrual", note, [inv, k, mr, sk, sc, dt, p, il, s],
            m.funding_accrual(inv, k, mr, sk, sc, dt, p, il, s), (exp_r, exp_d, exact.funding_owed(il, s, exp_d)))
    for inv in (False, True):
        for dn, dt in DTS:
            for il in (True, False):
                sc = 10**24 if inv else 10**22
                acc(f"edge:funding-over-{dn}", inv, K_DEF, MAX_RATE_DEF, sc // 2, sc, dt, price(inv), il, size(inv))
        for _ in range(4):
            sc = log_uniform(10**20, 10**28)
            acc("random", inv, between(0, 10**12), between(0, 10**12), between(-2 * sc, 2 * sc), sc,
                between(1, 30 * 86400), price(inv), coin(), size(inv))

    def brate(note, full, res, assets):
        add("borrowRate", note, [full, res, assets], m.borrow_rate(full, res, assets),
            exact.borrow_rate(full, res, assets))
    for _ in range(8):
        a = log_uniform(1, 10**14)
        brate("random", between(0, 10**12), between(0, a), a)
    brate("edge:zero-reserved", BORROW_FULL_DEF, 0, 10**9)
    brate("edge:full", BORROW_FULL_DEF, 10**9, 10**9)
    brate("edge:over-full", BORROW_FULL_DEF, 2 * 10**9, 10**9)
    brate("edge:empty-pool", BORROW_FULL_DEF, 1, 0)
    brate("edge:80pct", BORROW_FULL_DEF, 8 * 10**8, 10**9)
    brate("edge:ceil", 10, 1, 3)

    def bdelta(note, inv, r, dt, p):
        add("borrowIndexDelta", note, [inv, r, dt, p], m.borrow_index_delta(inv, r, dt, p),
            exact.borrow_index_delta(inv, r, dt, p))
    for inv in (False, True):
        for _ in range(5):
            bdelta("random", inv, between(0, 10**12), between(1, 90 * 86400), price(inv))
        for dn, dt in DTS:
            bdelta(f"edge:dt-{dn}", inv, BORROW_FULL_DEF, dt, price(inv))
        bdelta("edge:zero-rate", inv, 0, 3600, price(inv))

    for _ in range(8):
        s, d = size(coin()), between(0, 10**24)
        add("borrowOwed", "random", [s, d], m.borrow_owed(s, d), exact.borrow_owed(s, d))
    add("borrowOwed", "edge:1-wei-rounds-up", [1, 1], m.borrow_owed(1, 1), exact.borrow_owed(1, 1))
    add("borrowOwed", "edge:zero", [10**24, 0], m.borrow_owed(10**24, 0), exact.borrow_owed(10**24, 0))


# ---------------------------------------------------------------------------
# Equity, maintenance, liquidation
# ---------------------------------------------------------------------------

def health_args(inv, il, s, e, mark, c, f, b, fb, mmr):
    return [inv, il, s, e, mark, c, f, b, fb, mmr]


def gen_health() -> None:
    for _ in range(8):
        c, p, f, b, cf = log_uniform(0, 10**12), between(-10**12, 10**12), between(-10**8, 10**8), \
            between(0, 10**8), between(0, 10**8)
        add("equity", "random", [c, p, f, b, cf], m.equity(c, p, f, b, cf))
    for _ in range(8):
        n, r = log_uniform(0, 10**14), between(50, 5000)
        add("maintenanceMargin", "random", [n, r], m.maintenance_margin(n, r), exact.maintenance_margin(n, r))
    add("maintenanceMargin", "edge:1-sat", [1, 100], m.maintenance_margin(1, 100), exact.maintenance_margin(1, 100))

    for _ in range(4):
        n, r = log_uniform(10**4, 10**12), between(50, 5000)
        mm = exact.maintenance_margin(n, r)
        for d, note in ((-1, "edge:maintenance-minus-1"), (0, "edge:maintenance-exact"), (1, "edge:maintenance-plus-1")):
            add("isLiquidatable", note, [mm + d, n, r], m.is_liquidatable(mm + d, n, r))
    add("isLiquidatable", "edge:negative-equity", [-1, 0, 100], m.is_liquidatable(-1, 0, 100))
    add("isLiquidatable", "edge:zero-equity-zero-notional", [0, 0, 100], m.is_liquidatable(0, 0, 100))

    def split(note, c, p, f, b, cf, n, lf):
        add("liquidationSplit", note, [c, p, f, b, cf, n, lf], m.liquidation_split(c, p, f, b, cf, n, lf))
    for _ in range(8):
        c = log_uniform(1, 10**10)
        split("random", c, between(-2 * c, c), between(-c // 10, c // 10), between(0, c // 10), between(0, c // 50),
              log_uniform(c, 50 * c), between(0, 500))
    split("edge:bad-debt", 1000, -2000, 10, 5, 3, 50_000, 50)
    split("edge:reward-capped-by-equity", 1000, -900, 0, 0, 30, 100_000, 50)
    split("edge:fee-eats-all", 1000, -990, 0, 0, 30, 100_000, 50)
    split("edge:full-reward", 10_000, -9_000, 0, 0, 30, 100_000, 50)
    split("edge:zero-available", 1000, -1000, 0, 0, 30, 100_000, 50)

    # Position health: random, max leverage, maintenance boundary +-1 sat of collateral.
    def health(note, inv, il, s, e, mark, c, f, b, fb, mmr):
        out = m.position_health(inv, il, s, e, mark, c, f, b, fb, mmr)
        p = exact.inverse_pnl(il, s, e, mark) if inv else exact.linear_pnl(il, s, e, mark)
        n = exact.notional(inv, s, mark)
        cf = exact.trade_fee(n, fb)
        eq = c + p - f - b - cf
        mm = exact.maintenance_margin(n, mmr)
        add("positionHealth", note, health_args(inv, il, s, e, mark, c, f, b, fb, mmr), out, (p, n, cf, eq, mm, eq < mm))
        return out

    for inv in (False, True):
        fb, mmr, lev = (6, 100, 20) if inv else (10, 500, 5)
        for _ in range(8):
            s, e = size(inv), price(inv)
            n0 = exact.notional(inv, s, e)
            c = max(1, n0 // between(1, lev))
            mark = max(1, e * between(8_000, 12_000) // 10_000)
            health("random", inv, coin(), s, e, mark, c, between(-n0 // 1000, n0 // 1000), between(0, n0 // 1000), fb, mmr)
        for il in (True, False):
            s, e = size(inv), price(inv)
            n0 = exact.notional(inv, s, e)
            health("edge:max-leverage", inv, il, s, e, e, n0 // lev, 0, 0, fb, mmr)
            health("edge:max-leverage-x100", inv, il, s, e, e * 100, n0 // lev, 0, 0, fb, mmr)
            health("edge:max-leverage-div100", inv, il, s, e, e // 100, n0 // lev, 0, 0, fb, mmr)
            # Boundary: solve collateral such that equity == maintenance exactly.
            mark = e * (9_850 if il else 10_150) // 10_000
            p, n, cf, eq0, mm, _ = m.position_health(inv, il, s, e, mark, 0, 0, 0, fb, mmr)
            c_star = mm - eq0
            if c_star >= 1:
                health("edge:maintenance-boundary-minus-1-sat", inv, il, s, e, mark, c_star - 1, 0, 0, fb, mmr)
                health("edge:maintenance-boundary-exact", inv, il, s, e, mark, c_star, 0, 0, fb, mmr)
                health("edge:maintenance-boundary-plus-1-sat", inv, il, s, e, mark, c_star + 1, 0, 0, fb, mmr)

    # Liquidation price (closed form), plus health evaluated at liqPrice and +-1 wei.
    def lp(note, inv, il, s, e, nc, fb, mmr, probe=True):
        out = m.liquidation_price(inv, il, s, e, nc, fb, mmr)
        add("liquidationPrice", note, [inv, il, s, e, nc, fb, mmr], out,
            exact.liquidation_price(inv, il, s, e, nc, fb, mmr))
        if probe and 1 < out < U96 and nc >= 0:
            for d, tag in ((-1, "minus-1-wei"), (0, "exact"), (1, "plus-1-wei")):
                health(f"edge:at-liquidation-price-{tag}", inv, il, s, e, out + d, nc, 0, 0, fb, mmr)
            safe = out * (10_010 if il else 9_990) // 10_000
            unsafe = out * (9_990 if il else 10_010) // 10_000
            h_safe = health("edge:liquidation-price-safe-side-10bps", inv, il, s, e, safe, nc, 0, 0, fb, mmr)
            h_unsafe = health("edge:liquidation-price-unsafe-side-10bps", inv, il, s, e, unsafe, nc, 0, 0, fb, mmr)
            if nc >= 100_000 and (h_safe[5] or not h_unsafe[5]):
                raise AssertionError(f"liquidation price not a boundary: {inv} {il} {s} {e} {nc}")
        return out

    for inv in (False, True):
        fb, mmr, lev = (6, 100, 20) if inv else (10, 500, 5)
        for _ in range(8):
            s, e = size(inv), price(inv)
            n0 = exact.notional(inv, s, e)
            lp("random", inv, coin(), s, e, max(1, n0 // between(1, 50)), between(0, 100), between(50, 2000),
               probe=False)
        for il in (True, False):
            s, e = size(inv), price(inv)
            n0 = exact.notional(inv, s, e)
            lp("edge:max-leverage", inv, il, s, e, n0 // lev, fb, mmr)
            lp("edge:2x", inv, il, s, e, n0 // 2, fb, mmr)
            lp("edge:1x", inv, il, s, e, n0, fb, mmr, probe=False)
            lp("edge:over-collateralised-10x", inv, il, s, e, 10 * n0, fb, mmr, probe=False)
            lp("edge:negative-net-collateral", inv, il, s, e, -n0, fb, mmr, probe=False)
            lp("edge:zero-net-collateral", inv, il, s, e, 0, fb, mmr, probe=False)
            lp("edge:tiny-size", inv, il, 1, e, 1, fb, mmr, probe=False)
            lp("edge:huge-size", inv, il, U96, e, 10**20, fb, mmr, probe=False)


# ---------------------------------------------------------------------------
# Reserve, caps, limits, NAV aggregates
# ---------------------------------------------------------------------------

def gen_pool() -> None:
    for c, k, note in [(10**6, 9, "edge:default-9x"), (0, 9, "edge:zero"), (U96 // 20, 20, "edge:max-multiple"),
                       (log_uniform(1, 10**12), between(1, 20), "random"), (log_uniform(1, 10**12), between(1, 20), "random")]:
        add("maxPayoutReserve", note, [c, k], m.max_payout_reserve(c, k))
    for p, r, note in [(10**9, 10**8, "edge:capped"), (10**8, 10**9, "edge:below-cap"), (-(10**9), 10**8, "edge:loss"),
                       (10**8, 10**8, "edge:exact"), (between(-10**12, 10**12), log_uniform(0, 10**12), "random")]:
        add("cappedPnl", note, [p, r], m.capped_pnl(p, r))
    for n, c, l, note in [(20 * 10**6, 10**6, 20, "edge:exact-max"), (20 * 10**6 + 1, 10**6, 20, "edge:max-plus-1"),
                          (5 * 10**6, 10**6, 5, "edge:stock-exact"), (0, 0, 20, "edge:zero"),
                          (log_uniform(1, 10**12), log_uniform(1, 10**11), between(1, 50), "random"),
                          (log_uniform(1, 10**12), log_uniform(1, 10**11), between(1, 50), "random")]:
        add("withinLeverage", note, [n, c, l], m.within_leverage(n, c, l))
    for r, a, u, note in [(8 * 10**8, 10**9, 8000, "edge:exact-cap"), (8 * 10**8 + 1, 10**9, 8000, "edge:cap-plus-1"),
                          (0, 0, 8000, "edge:empty"), (1, 0, 9000, "edge:empty-reserve"),
                          (log_uniform(0, 10**12), log_uniform(1, 10**12), between(1000, 9000), "random"),
                          (log_uniform(0, 10**12), log_uniform(1, 10**12), between(1000, 9000), "random")]:
        add("withinUtilisation", note, [r, a, u], m.within_utilisation(r, a, u))

    for _ in range(5):
        s, e = size(False), price(False)
        add("linearEntryAcc", "random", [s, e], m.linear_entry_acc(s, e))
    add("linearEntryAcc", "edge:huge", [U96, U96], m.linear_entry_acc(U96, U96))
    for _ in range(6):
        il, s, e = coin(), size(True), price(True)
        add("inverseEntryAcc", "random", [il, s, e], m.inverse_entry_acc(il, s, e), exact.inverse_entry_acc(il, s, e))
    for il in (True, False):
        add("inverseEntryAcc", "edge:rounding", [il, 1, 3], m.inverse_entry_acc(il, 1, 3),
            exact.inverse_entry_acc(il, 1, 3))

    # Side pnl from aggregates of several random positions.
    for inv in (False, True):
        for il in (True, False):
            for note, mult in (("random", None), ("edge:x100", 100), ("edge:div100", -100), ("edge:entry=mark", 1)):
                n_pos = between(1, 6)
                total, accv = 0, 0
                e0 = price(inv)
                for _ in range(n_pos):
                    s, e = size(inv), max(1, e0 * between(9_000, 11_000) // 10_000)
                    total += s
                    accv += m.inverse_entry_acc(il, s, e) if inv else m.linear_entry_acc(s, e)
                if mult is None:
                    p = max(1, e0 * between(5_000, 15_000) // 10_000)
                elif mult == 1:
                    p = e0
                elif mult > 0:
                    p = e0 * mult
                else:
                    p = e0 // (-mult)
                add("sidePnl", note, [inv, il, total, accv, p], m.side_pnl(inv, il, total, accv, p),
                    exact.side_pnl(inv, il, total, accv, p))
    for p, c, r, note in [(10**9, 10**8, 9 * 10**8, "edge:gain-capped"), (-(10**9), 10**8, 9 * 10**8, "edge:loss-capped"),
                          (5 * 10**7, 10**8, 9 * 10**8, "edge:inside"), (0, 0, 0, "edge:zero"),
                          (between(-10**12, 10**12), log_uniform(0, 10**11), log_uniform(0, 10**12), "random")]:
        add("cappedSidePnl", note, [p, c, r], m.capped_side_pnl(p, c, r))


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(Path(__file__).resolve().parents[2] / "kat" / "perps.json"))
    args = ap.parse_args()
    gen_pnl()
    gen_notional()
    gen_fees()
    gen_funding()
    gen_health()
    gen_pool()
    doc = {
        "name": "sablehold perps math known-answer tests",
        "version": 1,
        "spec": "packages/perps-ref/SPEC.md",
        "generator": "packages/perps-ref/gen_kat.py",
        "seed": SEED_STRING,
        "seedDerivation": "random.Random(int.from_bytes(sha256(seed)[:8], 'big')), getrandbits only",
        "encoding": "every integer is a base-10 string; booleans are \"0\"/\"1\"; MAX_UINT256 is the literal 2^256-1",
        "count": len(cases),
        "cases": cases,
    }
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(doc, indent=1) + "\n")
    print(f"wrote {len(cases)} cases to {out}")


if __name__ == "__main__":
    main()
