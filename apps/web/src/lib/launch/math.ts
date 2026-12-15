// Pons v2 bonding-curve arithmetic, reproduced in the curve's own integer order from Pons' integration docs
// ("Getting a quote", https://docs.ponsfamily.com/v2). Pons exposes no quote function on chain; a quote made
// this way matches the settled trade when nothing moves in between. Pure: every input is read from the curve.

export const BPS = 10_000n;

const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;

/** Constant product, no fee (both directions charge fees outside this step). */
export function amountOut(inAmount: bigint, reserveIn: bigint, reserveOut: bigint): bigint {
  return (inAmount * reserveOut) / (reserveIn + inAmount);
}

export function amountIn(outAmount: bigint, reserveIn: bigint, reserveOut: bigint): bigint {
  return (outAmount * reserveIn) / (reserveOut - outAmount) + 1n;
}

export interface CurveState {
  /** getReserves().quoteReserve: pricing reserve incl. the phantom quote, excl. pending fees. */
  quoteReserve: bigint;
  /** getReserves().tokenReserve */
  tokenReserve: bigint;
  sellableTokens: bigint;
  feeBps: bigint;
  creatorTaxBps: bigint;
}

export interface BuyQuote {
  tokensOut: bigint;
  /** Quote asset actually spent (less than quoteIn when the fill is clamped at the reserved allocation). */
  spent: bigint;
  refund: bigint;
  /** Trade fee + creator tax + snipe tax on the spent amount, before any clamp repricing. */
  fees: bigint;
  snipeBps: bigint;
  clamped: boolean;
}

/** Quote asset in, launch token out. `rawSnipeBps` is currentSnipeTaxBps(recipient). */
export function quoteBuy(s: CurveState, quoteIn: bigint, rawSnipeBps: bigint): BuyQuote {
  // The snipe tax is capped so the buyer always nets at least 1% of spend.
  let snipeBps = rawSnipeBps;
  if (snipeBps > 0n) {
    const maxSnipeBps = BPS - s.feeBps - s.creatorTaxBps - 100n;
    if (snipeBps > maxSnipeBps) snipeBps = maxSnipeBps;
  }
  let spent = quoteIn;
  const fee = (spent * s.feeBps) / BPS;
  const tax = (spent * s.creatorTaxBps) / BPS;
  const snipeTax = (spent * snipeBps) / BPS;
  let tokensOut = amountOut(spent - fee - tax - snipeTax, s.quoteReserve, s.tokenReserve);
  let clamped = false;
  if (tokensOut > s.sellableTokens) {
    clamped = true;
    tokensOut = s.sellableTokens;
    if (s.sellableTokens === 0n) {
      spent = 0n;
    } else {
      const net = amountIn(s.sellableTokens, s.quoteReserve, s.tokenReserve);
      const grossed = ceilDiv(net * BPS, BPS - s.feeBps - s.creatorTaxBps - snipeBps);
      spent = grossed < quoteIn ? grossed : quoteIn;
    }
  }
  return { tokensOut, spent, refund: quoteIn - spent, fees: fee + tax + snipeTax, snipeBps, clamped };
}

export interface SellQuote {
  quoteOut: bigint;
  fees: bigint;
}

/** Launch token in, quote asset out. A sell is priced first and the fees come off the output. */
export function quoteSell(s: Pick<CurveState, "quoteReserve" | "tokenReserve" | "feeBps" | "creatorTaxBps">, tokensIn: bigint): SellQuote {
  const gross = amountOut(tokensIn, s.tokenReserve, s.quoteReserve);
  const fee = (gross * s.feeBps) / BPS;
  const tax = (gross * s.creatorTaxBps) / BPS;
  return { quoteOut: gross - fee - tax, fees: fee + tax };
}

/** Lower bound for a trade's output after a tolerance in bps (rounded down). */
export function withTolerance(amount: bigint, toleranceBps: bigint): bigint {
  if (toleranceBps < 0n || toleranceBps > BPS) throw new RangeError("tolerance out of range");
  return (amount * (BPS - toleranceBps)) / BPS;
}

/**
 * Share of the sellable allocation already bought, in bps (0..10000). The curve graduates when its token balance
 * falls to the reserved allocation, which is the same point as raising the graduation threshold.
 */
export function progressBps(launchSupply: bigint, reservedTokens: bigint, sellableTokens: bigint): bigint {
  const sellableAtLaunch = launchSupply - reservedTokens;
  if (sellableAtLaunch <= 0n) return 0n;
  const sold = sellableAtLaunch - sellableTokens;
  if (sold <= 0n) return 0n;
  if (sold >= sellableAtLaunch) return BPS;
  return (sold * BPS) / sellableAtLaunch;
}

/**
 * Marginal price, quote per whole token, scaled to `quoteDecimals` (display only, carries no slippage).
 * Both reserves are raw units; the token has `tokenDecimals`.
 */
export function spotPrice(quoteReserve: bigint, tokenReserve: bigint, tokenDecimals: number): bigint {
  if (tokenReserve === 0n) return 0n;
  return (quoteReserve * 10n ** BigInt(tokenDecimals)) / tokenReserve;
}

/** The curve's reserved allocation for a supply, phantom quote and threshold (PonsV2BondingCurve.initialize). */
export function reservedFor(supply: bigint, phantomQuote: bigint, graduationThreshold: bigint): bigint {
  return (supply * phantomQuote) / (phantomQuote + graduationThreshold);
}
