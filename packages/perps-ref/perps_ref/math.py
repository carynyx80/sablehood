"""Sablehood perps math — Python reference (normative together with SPEC.md).

Every value is computed with ``decimal.Decimal`` at 80 significant digits and then
rounded to an integer with the direction documented in SPEC.md. Rounding is always
against the trader (towards the pool); see SPEC.md section 2 for the four modes.

The module also contains ``exact_*`` helpers that recompute the same results using
pure Python integers. ``gen_kat.py`` asserts that both agree for every case, so a
Decimal precision problem can never leak into ``kat/perps.json``.
"""

from __future__ import annotations

from decimal import ROUND_CEILING, ROUND_DOWN, ROUND_FLOOR, Context, Decimal

CTX = Context(prec=80)

WAD = 10**18
E36 = 10**36
E44 = 10**44
SATS_PER_BTC = 10**8
INV_INDEX_SCALE = 10**26  # 1e8 (sats/BTC) * 1e36 / 1e18 (rate scale), see SPEC 7.2
BPS = 10_000
MAX_UINT256 = 2**256 - 1

FEE_SPLIT_LP_BPS = 6_000
FEE_SPLIT_INSURANCE_BPS = 1_000
FEE_SPLIT_PROTOCOL_BPS = 3_000


# ---------------------------------------------------------------------------
# Rounding primitives
# ---------------------------------------------------------------------------

def _d(x: int) -> Decimal:
    return Decimal(int(x))


def _q(num: Decimal, den: Decimal) -> Decimal:
    if den == 0:
        raise ZeroDivisionError("division by zero")
    return CTX.divide(num, den)


def _mul(*xs: int) -> Decimal:
    acc = Decimal(1)
    for x in xs:
        acc = CTX.multiply(acc, _d(x))
    return acc


def floor_div(num: Decimal, den: Decimal) -> int:
    """Round towards negative infinity."""
    return int(_q(num, den).to_integral_value(rounding=ROUND_FLOOR))


def ceil_div(num: Decimal, den: Decimal) -> int:
    """Round towards positive infinity."""
    return int(_q(num, den).to_integral_value(rounding=ROUND_CEILING))


def trunc_div(num: Decimal, den: Decimal) -> int:
    """Round towards zero."""
    return int(_q(num, den).to_integral_value(rounding=ROUND_DOWN))


def _sign(is_long: bool) -> int:
    return 1 if is_long else -1


# ---------------------------------------------------------------------------
# PnL and notional (SPEC 4)
# ---------------------------------------------------------------------------

def linear_pnl(is_long: bool, size: int, entry: int, exit_: int) -> int:
    """pnl = sign * size * (exit - entry) / 1e36, rounded towards -inf (floor)."""
    num = _mul(_sign(is_long), size, exit_ - entry)
    return floor_div(num, _d(E36))


def inverse_pnl(is_long: bool, size: int, entry: int, exit_: int) -> int:
    """pnl = sign * size * 1e8 * (exit - entry) / (entry * exit), floor."""
    if entry <= 0 or exit_ <= 0:
        raise ValueError("price must be > 0")
    num = _mul(_sign(is_long), size, SATS_PER_BTC, exit_ - entry)
    return floor_div(num, _mul(entry, exit_))


def linear_notional(size: int, price: int) -> int:
    """notional sats = size * price / 1e36, ceil."""
    return ceil_div(_mul(size, price), _d(E36))


def inverse_notional(size: int, price: int) -> int:
    """notional sats = size * 1e8 / price, ceil."""
    if price <= 0:
        raise ValueError("price must be > 0")
    return ceil_div(_mul(size, SATS_PER_BTC), _d(price))


def notional(inverse: bool, size: int, price: int) -> int:
    return inverse_notional(size, price) if inverse else linear_notional(size, price)


def pnl(inverse: bool, is_long: bool, size: int, entry: int, exit_: int) -> int:
    return inverse_pnl(is_long, size, entry, exit_) if inverse else linear_pnl(is_long, size, entry, exit_)


# ---------------------------------------------------------------------------
# Fees (SPEC 5)
# ---------------------------------------------------------------------------

def trade_fee(notional_sats: int, fee_bps: int) -> int:
    """ceil(notional * feeBps / 10_000)."""
    return ceil_div(_mul(notional_sats, fee_bps), _d(BPS))


def skew_fee(notional_sats: int, fee_bps: int, cap_bps: int, skew_before: int, skew_after: int,
             skew_scale: int) -> tuple[int, int, int, int]:
    """Returns (fee, baseFee, skewCharge, skewDiscount)."""
    if skew_scale <= 0:
        raise ValueError("skewScale must be > 0")
    base = trade_fee(notional_sats, fee_bps)
    a0, a1 = abs(skew_before), abs(skew_after)
    charge = 0
    discount = 0
    den = _mul(skew_scale, BPS)
    if a1 > a0:
        charge = ceil_div(_mul(notional_sats, cap_bps, min(a1, skew_scale)), den)
    elif a1 < a0:
        discount = floor_div(_mul(notional_sats, cap_bps, min(a0, skew_scale)), den)
    fee = max(0, base + charge - discount)
    return fee, base, charge, discount


def fee_split(fee: int) -> tuple[int, int, int]:
    """Returns (lp, insurance, protocol). Protocol and insurance floor; dust stays with LP."""
    protocol = floor_div(_mul(fee, FEE_SPLIT_PROTOCOL_BPS), _d(BPS))
    insurance = floor_div(_mul(fee, FEE_SPLIT_INSURANCE_BPS), _d(BPS))
    return fee - protocol - insurance, insurance, protocol


# ---------------------------------------------------------------------------
# Funding and borrow (SPEC 6, 7)
# ---------------------------------------------------------------------------

def funding_rate(k: int, max_rate: int, skew: int, skew_scale: int) -> int:
    """clamp(trunc(k * skew / skewScale), -maxRate, maxRate). 1e18 = 100% of notional per second."""
    if skew_scale <= 0:
        raise ValueError("skewScale must be > 0")
    r = trunc_div(_mul(k, skew), _d(skew_scale))
    return max(-max_rate, min(max_rate, r))


def funding_index_delta(inverse: bool, rate: int, dt: int, price: int) -> int:
    """Index delta in sats*1e18 per 1e18 size units, truncated towards zero."""
    if price <= 0:
        raise ValueError("price must be > 0")
    if inverse:
        return trunc_div(_mul(rate, dt, INV_INDEX_SCALE), _d(price))
    return trunc_div(_mul(rate, dt, price), _d(WAD))


def funding_owed(is_long: bool, size: int, delta_index: int) -> int:
    """Signed funding owed by the trader (positive = trader pays), ceil (towards +inf)."""
    return ceil_div(_mul(_sign(is_long), size, delta_index), _d(E36))


def borrow_rate(rate_at_full: int, reserved: int, assets: int) -> int:
    """rateAtFull * utilisation, ceil; utilisation = reserved / assets capped at 1."""
    if reserved == 0:
        return 0
    if reserved >= assets:
        return rate_at_full
    return ceil_div(_mul(rate_at_full, reserved), _d(assets))


def borrow_index_delta(inverse: bool, rate: int, dt: int, price: int) -> int:
    if price <= 0:
        raise ValueError("price must be > 0")
    if inverse:
        return ceil_div(_mul(rate, dt, INV_INDEX_SCALE), _d(price))
    return ceil_div(_mul(rate, dt, price), _d(WAD))


def borrow_owed(size: int, delta_index: int) -> int:
    return ceil_div(_mul(size, delta_index), _d(E36))


# ---------------------------------------------------------------------------
# Equity, maintenance, liquidation (SPEC 8, 9)
# ---------------------------------------------------------------------------

def equity(collateral: int, pnl_: int, funding: int, borrow: int, close_fee: int) -> int:
    return collateral + pnl_ - funding - borrow - close_fee


def maintenance_margin(notional_sats: int, mmr_bps: int) -> int:
    return ceil_div(_mul(notional_sats, mmr_bps), _d(BPS))


def is_liquidatable(equity_: int, notional_sats: int, mmr_bps: int) -> bool:
    return equity_ < maintenance_margin(notional_sats, mmr_bps)


def liquidation_fee(notional_sats: int, liq_fee_bps: int) -> int:
    """Liquidator fee cap, floor (the remainder goes to the pool)."""
    return floor_div(_mul(notional_sats, liq_fee_bps), _d(BPS))


def liquidation_split(collateral: int, pnl_: int, funding: int, borrow: int, close_fee: int,
                      notional_sats: int, liq_fee_bps: int) -> tuple[int, int, int, int, int]:
    """Returns (available, feePaid, liquidatorReward, toPool, badDebt)."""
    available = collateral + pnl_ - funding - borrow
    pos = max(available, 0)
    fee_paid = min(close_fee, pos)
    after = pos - fee_paid
    reward = min(liquidation_fee(notional_sats, liq_fee_bps), after)
    to_pool = after - reward
    bad_debt = max(-available, 0)
    return available, fee_paid, reward, to_pool, bad_debt


def position_health(inverse: bool, is_long: bool, size: int, entry: int, mark: int, collateral: int,
                    funding: int, borrow: int, fee_bps: int, mmr_bps: int) -> tuple[int, int, int, int, int, bool]:
    """Returns (pnl, notional, closeFee, equity, maintenance, liquidatable)."""
    p = pnl(inverse, is_long, size, entry, mark)
    n = notional(inverse, size, mark)
    cf = trade_fee(n, fee_bps)
    eq = equity(collateral, p, funding, borrow, cf)
    mm = maintenance_margin(n, mmr_bps)
    return p, n, cf, eq, mm, eq < mm


def liquidation_price(inverse: bool, is_long: bool, size: int, entry: int, net_collateral: int,
                      fee_bps: int, mmr_bps: int) -> int:
    """Closed-form boundary price (SPEC 9.3).

    Long: liquidatable iff price <= result (0 = never, MAX_UINT256 = always).
    Short: liquidatable iff price >= result (MAX_UINT256 = never, 0 = always).
    """
    m = fee_bps + mmr_bps
    if m >= BPS:
        raise ValueError("feeBps + mmrBps must be < 10_000")
    if size <= 0 or entry <= 0:
        raise ValueError("size and entry must be > 0")
    if not inverse:
        if is_long:
            num = CTX.subtract(_mul(size, entry, BPS), _mul(net_collateral, E36, BPS))
            if num <= 0:
                return 0
            return ceil_div(num, _mul(size, BPS - m))
        num = CTX.add(_mul(size, entry, BPS), _mul(net_collateral, E36, BPS))
        if num <= 0:
            return 0
        return floor_div(num, _mul(size, BPS + m))
    s = size * SATS_PER_BTC
    if is_long:
        x = CTX.add(_mul(net_collateral, entry), _d(s))
        if x <= 0:
            return MAX_UINT256
        return ceil_div(_mul(s, BPS + m, entry), CTX.multiply(_d(BPS), x))
    y = CTX.subtract(_d(s), _mul(net_collateral, entry))
    if y <= 0:
        return MAX_UINT256
    return floor_div(_mul(s, BPS - m, entry), CTX.multiply(_d(BPS), y))


# ---------------------------------------------------------------------------
# Reserve, caps, limits (SPEC 10)
# ---------------------------------------------------------------------------

def max_payout_reserve(collateral: int, max_profit_multiple: int) -> int:
    return collateral * max_profit_multiple


def capped_pnl(pnl_: int, reserve: int) -> int:
    return min(pnl_, reserve)


def within_leverage(notional_sats: int, collateral: int, max_leverage_x: int) -> bool:
    return notional_sats <= collateral * max_leverage_x


def within_utilisation(reserved_after: int, assets: int, max_util_bps: int) -> bool:
    return reserved_after * BPS <= assets * max_util_bps


# ---------------------------------------------------------------------------
# Pool NAV aggregates (SPEC 11)
# ---------------------------------------------------------------------------

def linear_entry_acc(size: int, entry: int) -> int:
    """Contribution of one position to the linear entry accumulator (sats * 1e36), exact."""
    return size * entry


def inverse_entry_acc(is_long: bool, size: int, entry: int) -> int:
    """Contribution to the inverse accumulator: size * 1e44 / entry (sats * 1e36).

    Long: ceil, short: floor (both overstate the trader side, so NAV is never overstated).
    """
    if entry <= 0:
        raise ValueError("entry must be > 0")
    q = _q(_mul(size, E44), _d(entry))
    return int(q.to_integral_value(rounding=ROUND_CEILING if is_long else ROUND_FLOOR))


def side_pnl(inverse: bool, is_long: bool, total_size: int, entry_acc: int, price: int) -> int:
    """Unrealised pnl of a whole market side from accumulators, ceil (towards the trader)."""
    if price <= 0:
        raise ValueError("price must be > 0")
    if not inverse:
        cur = _mul(total_size, price)
        diff = CTX.subtract(cur, _d(entry_acc)) if is_long else CTX.subtract(_d(entry_acc), cur)
        return ceil_div(diff, _d(E36))
    q = _q(_mul(total_size, E44), _d(price))
    if is_long:
        cur = int(q.to_integral_value(rounding=ROUND_FLOOR))
        return ceil_div(_d(entry_acc - cur), _d(E36))
    cur = int(q.to_integral_value(rounding=ROUND_CEILING))
    return ceil_div(_d(cur - entry_acc), _d(E36))


def capped_side_pnl(pnl_: int, collateral: int, reserve: int) -> int:
    """clamp(pnl, -collateral, reserve)."""
    return max(-collateral, min(reserve, pnl_))


def pool_nav(assets: int, capped_side_pnls: list[int]) -> int:
    return max(0, assets - sum(capped_side_pnls))


# ---------------------------------------------------------------------------
# Composite: funding accrual
# ---------------------------------------------------------------------------

def funding_accrual(inverse: bool, k: int, max_rate: int, skew: int, skew_scale: int, dt: int, price: int,
                    is_long: bool, size: int) -> tuple[int, int, int]:
    """Returns (rate, indexDelta, owed)."""
    r = funding_rate(k, max_rate, skew, skew_scale)
    d = funding_index_delta(inverse, r, dt, price)
    return r, d, funding_owed(is_long, size, d)


# ---------------------------------------------------------------------------
# Independent integer re-implementation (cross-check only)
# ---------------------------------------------------------------------------

def _ifloor(a: int, b: int) -> int:
    if b < 0:
        a, b = -a, -b
    return a // b


def _iceil(a: int, b: int) -> int:
    return -_ifloor(-a, b)


def _itrunc(a: int, b: int) -> int:
    q = abs(a) // abs(b)
    return q if (a >= 0) == (b > 0) else -q


class exact:  # noqa: N801 - namespace
    @staticmethod
    def linear_pnl(is_long, size, entry, exit_):
        return _ifloor(_sign(is_long) * size * (exit_ - entry), E36)

    @staticmethod
    def inverse_pnl(is_long, size, entry, exit_):
        return _ifloor(_sign(is_long) * size * SATS_PER_BTC * (exit_ - entry), entry * exit_)

    @staticmethod
    def notional(inverse, size, price):
        return _iceil(size * SATS_PER_BTC, price) if inverse else _iceil(size * price, E36)

    @staticmethod
    def trade_fee(n, bps):
        return _iceil(n * bps, BPS)

    @staticmethod
    def skew_fee(n, fee_bps, cap_bps, s0, s1, scale):
        base = _iceil(n * fee_bps, BPS)
        a0, a1 = abs(s0), abs(s1)
        charge = _iceil(n * cap_bps * min(a1, scale), scale * BPS) if a1 > a0 else 0
        disc = _ifloor(n * cap_bps * min(a0, scale), scale * BPS) if a1 < a0 else 0
        return max(0, base + charge - disc), base, charge, disc

    @staticmethod
    def funding_rate(k, max_rate, skew, scale):
        return max(-max_rate, min(max_rate, _itrunc(k * skew, scale)))

    @staticmethod
    def funding_index_delta(inverse, rate, dt, price):
        return _itrunc(rate * dt * INV_INDEX_SCALE, price) if inverse else _itrunc(rate * dt * price, WAD)

    @staticmethod
    def funding_owed(is_long, size, d):
        return _iceil(_sign(is_long) * size * d, E36)

    @staticmethod
    def borrow_rate(full, reserved, assets):
        if reserved == 0:
            return 0
        if reserved >= assets:
            return full
        return _iceil(full * reserved, assets)

    @staticmethod
    def borrow_index_delta(inverse, rate, dt, price):
        return _iceil(rate * dt * INV_INDEX_SCALE, price) if inverse else _iceil(rate * dt * price, WAD)

    @staticmethod
    def borrow_owed(size, d):
        return _iceil(size * d, E36)

    @staticmethod
    def maintenance_margin(n, mmr):
        return _iceil(n * mmr, BPS)

    @staticmethod
    def liquidation_price(inverse, is_long, size, entry, c, fee_bps, mmr_bps):
        m = fee_bps + mmr_bps
        if not inverse:
            if is_long:
                num = size * entry * BPS - c * E36 * BPS
                return 0 if num <= 0 else _iceil(num, size * (BPS - m))
            num = size * entry * BPS + c * E36 * BPS
            return 0 if num <= 0 else _ifloor(num, size * (BPS + m))
        s = size * SATS_PER_BTC
        if is_long:
            x = c * entry + s
            return MAX_UINT256 if x <= 0 else _iceil(s * (BPS + m) * entry, BPS * x)
        y = s - c * entry
        return MAX_UINT256 if y <= 0 else _ifloor(s * (BPS - m) * entry, BPS * y)

    @staticmethod
    def inverse_entry_acc(is_long, size, entry):
        return _iceil(size * E44, entry) if is_long else _ifloor(size * E44, entry)

    @staticmethod
    def side_pnl(inverse, is_long, total, acc, price):
        if not inverse:
            diff = total * price - acc if is_long else acc - total * price
            return _iceil(diff, E36)
        if is_long:
            return _iceil(acc - _ifloor(total * E44, price), E36)
        return _iceil(_iceil(total * E44, price) - acc, E36)
