"""Property tests for the perps reference math (pytest)."""

from __future__ import annotations

import json
import random
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from perps_ref import math as m  # noqa: E402
from perps_ref.math import exact  # noqa: E402

U96 = 2**96 - 1
R = random.Random(20261214)


def rint(lo, hi):
    return R.randint(lo, hi)


def test_decimal_matches_integer_fuzz():
    for _ in range(3000):
        inv, il = R.random() < 0.5, R.random() < 0.5
        s, e, x = rint(1, U96), rint(1, U96), rint(1, U96)
        assert m.pnl(inv, il, s, e, x) == (exact.inverse_pnl(il, s, e, x) if inv else exact.linear_pnl(il, s, e, x))
        assert m.notional(inv, s, x) == exact.notional(inv, s, x)
        c = rint(-U96, U96)
        fb, mmr = rint(0, 100), rint(50, 5000)
        assert m.liquidation_price(inv, il, s, e, c, fb, mmr) == exact.liquidation_price(inv, il, s, e, c, fb, mmr)
        acc = m.inverse_entry_acc(il, s, e)
        assert acc == exact.inverse_entry_acc(il, s, e)
        assert m.side_pnl(inv, il, s, acc if inv else s * e, x) == exact.side_pnl(inv, il, s, acc if inv else s * e, x)


def test_rounding_is_against_the_trader():
    # A gain of half a sat rounds to 0, a loss of half a sat rounds to -1.
    half = 5 * 10**17  # size * diff = 5e35 = half a sat
    assert m.linear_pnl(True, half, 10**18, 2 * 10**18) == 0
    assert m.linear_pnl(True, half, 2 * 10**18, 10**18) == -1
    assert m.linear_pnl(False, half, 10**18, 2 * 10**18) == -1
    assert m.funding_owed(True, 1, 1) == 1      # payer pays 1 wei-sat
    assert m.funding_owed(False, 1, 1) == 0     # receiver receives 0
    assert m.borrow_owed(1, 1) == 1
    assert m.trade_fee(1, 1) == 1
    assert m.linear_notional(1, 1) == 1


def test_funding_zero_sum_dust_to_pool():
    for _ in range(500):
        d = rint(-10**24, 10**24)
        long_size, short_size = rint(1, U96), rint(1, U96)
        paid_by_longs = m.funding_owed(True, long_size, d)
        paid_by_shorts = m.funding_owed(False, short_size, d)
        # Exact real-valued flows: longs pay L*d, shorts pay -S*d; pool takes (L-S)*d. Rounding only adds to pool.
        pool_share = paid_by_longs + paid_by_shorts
        exact_pool = (long_size - short_size) * d / 10**36
        assert pool_share >= exact_pool - 1e-9 * abs(exact_pool) - 1e-12


def test_skew_fee_never_negative_and_charges_increase():
    for _ in range(1000):
        sc = rint(1, 10**28)
        s0, s1 = rint(-3 * sc, 3 * sc), rint(-3 * sc, 3 * sc)
        n = rint(0, 10**14)
        fee, base, charge, disc = m.skew_fee(n, rint(0, 100), rint(0, 100), s0, s1, sc)
        assert fee >= 0
        assert charge == 0 or abs(s1) > abs(s0)
        assert disc == 0 or abs(s1) < abs(s0)
        assert fee == max(0, base + charge - disc)


def test_fee_split_sums():
    for _ in range(500):
        f = rint(0, U96)
        lp, ins, prot = m.fee_split(f)
        assert lp + ins + prot == f and lp >= ins >= 0 and prot >= 0


def test_liquidation_price_is_boundary():
    """Away from rounding noise, the closed form separates safe from liquidatable prices."""
    for _ in range(400):
        inv, il = R.random() < 0.5, R.random() < 0.5
        e = rint(10**21, 10**24) if inv else rint(10**18, 10**26)
        s = rint(10**20, 10**27)
        n0 = m.notional(inv, s, e)
        lev = rint(1, 50)
        c = n0 // lev
        if c < 10**5:
            continue
        fb, mmr = rint(0, 100), rint(50, 150)
        lp = m.liquidation_price(inv, il, s, e, c, fb, mmr)
        if lp in (0, m.MAX_UINT256):
            continue
        safe = lp * (10_010 if il else 9_990) // 10_000
        unsafe = lp * (9_990 if il else 10_010) // 10_000
        assert not m.position_health(inv, il, s, e, safe, c, 0, 0, fb, mmr)[5]
        if unsafe > 0:
            assert m.position_health(inv, il, s, e, unsafe, c, 0, 0, fb, mmr)[5]


def test_liquidation_split_conserves_value():
    for _ in range(500):
        c = rint(0, 10**12)
        pnl = rint(-3 * c - 10, 3 * c + 10)
        f, b, cf = rint(-10**6, 10**6), rint(0, 10**6), rint(0, 10**6)
        avail, fee, reward, to_pool, bad = m.liquidation_split(c, pnl, f, b, cf, rint(0, 10**13), rint(0, 500))
        assert fee + reward + to_pool == max(avail, 0)
        assert bad == max(-avail, 0)


def test_side_pnl_matches_sum_of_positions_within_rounding():
    for _ in range(200):
        inv, il = R.random() < 0.5, R.random() < 0.5
        positions = [(rint(10**18, 10**26), rint(10**21, 10**24) if inv else rint(10**18, 10**26)) for _ in range(5)]
        price = rint(10**21, 10**24) if inv else rint(10**18, 10**26)
        total = sum(s for s, _ in positions)
        acc = sum(m.inverse_entry_acc(il, s, e) if inv else s * e for s, e in positions)
        agg = m.side_pnl(inv, il, total, acc, price)
        per = sum(m.pnl(inv, il, s, e, price) for s, e in positions)
        # Aggregate rounds towards the trader; per-position rounds against: agg >= per, gap bounded.
        assert agg >= per
        assert agg - per <= len(positions) + 2


def test_kat_file_is_reproducible(tmp_path):
    out = tmp_path / "perps.json"
    subprocess.run([sys.executable, str(ROOT / "gen_kat.py"), "--out", str(out)], check=True, capture_output=True)
    committed = ROOT.parents[1] / "kat" / "perps.json"
    assert out.read_text() == committed.read_text()
    doc = json.loads(committed.read_text())
    assert doc["count"] == len(doc["cases"]) >= 300
