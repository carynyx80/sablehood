// [DEFAULT] risk parameters: design choices, not facts. Each has hard on-chain bounds
// (mirrored in SableRiskConfig / SableBridge). Carynyx may change values within bounds via the governor.
// Units: bps = 1/10,000; durations in seconds; sats are integers.

export interface Bounded { value: number; min: number; max: number; unit: string }
const b = (value: number, min: number, max: number, unit: string): Bounded => ({ value, min, max, unit });

const HOUR = 3600;
const DAY = 24 * HOUR;

export const risk = {
  vault: {
    exitDelay: 14 * DAY, // Appendix Q constant (not adjustable)
    exitWindow: 7 * DAY,
  },
  spot: {
    slippageBps: b(50, 10, 500, "bps"),
    slippageWarnAboveBps: 100,
    deadlineSec: b(600, 60, 3600, "s"),
    maxOracleDeviationBps: b(300, 50, 1000, "bps"),
  },
  bridge: {
    minConf: b(6, 3, 100, "blocks"),
    minDepositSats: b(10_000, 546, 1_000_000, "sats"),
    perDepositCapSats: b(10_000_000, 100_000, 2_100_000_000_000_000, "sats"),
    mintLimitPer24hSats: b(200_000_000, 1_000_000, 2_100_000_000_000_000, "sats"),
    globalSupplyCapSats: b(1_000_000_000, 1_000_000, 2_100_000_000_000_000, "sats"),
    minWithdrawalSats: b(20_000, 546, 10_000_000, "sats"),
    payoutSlaSec: b(24 * HOUR, 1 * HOUR, 7 * DAY, "s"),
    pauseExpirySec: b(14 * DAY, 1 * DAY, 30 * DAY, "s"),
    maxAttestationAgeSec: b(2 * HOUR, 10 * 60, 24 * HOUR, "s"),
    reservesIntervalSec: 600,
    custodyThreshold: { m: 2, n: 3 },
  },
  perps: {
    feeBps: { btc: b(6, 0, 100, "bps"), stock: b(10, 0, 100, "bps") },
    skewFeeCapBps: b(20, 0, 100, "bps"),
    maxLeverageX: { btc: b(20, 1, 50, "x"), stock: b(5, 1, 50, "x") },
    mmrBps: { btc: b(100, 50, 5000, "bps"), stock: b(500, 50, 5000, "bps") },
    maxProfitMultiple: b(9, 1, 20, "x"),
    maxUtilisationBps: b(8000, 1000, 9000, "bps"),
    liqFeeBps: b(50, 0, 500, "bps"),
    feeSplitBps: { lp: 6000, insurance: 1000, protocol: 3000 },
    lpCooldownSec: b(48 * HOUR, 1 * HOUR, 14 * DAY, "s"),
    maxExecutionDelaySec: b(120, 10, 3600, "s"),
    fundingPokeSec: HOUR,
    // Order ticket default for the acceptable price (UI only; the user edits it per order).
    acceptablePriceToleranceBps: b(50, 1, 500, "bps"),
    // Funding: rate/s = clamp(k * skew / skewScale, ±maxRate). Values in 1e18 fixed point per second.
    fundingK1e18: b(1e9, 0, 1e12, "1e18/s"),
    fundingMaxRate1e18: b(3e9, 0, 1e12, "1e18/s"), // ≈ 9.5%/yr-ish of notional per unit skew cap; design default
    borrowRateAtFullUtil1e18: b(1e9, 0, 1e12, "1e18/s"),
    // BTC-USD market launch values (sizes in USD x 1e18; mirrored in deploy/robinhood-mainnet.env M0_*).
    btcUsdMarket: {
      oiCapPerSideUsd: 25_000, // small at launch (spec: stage 3 starts with small OI caps)
      skewScaleUsd: 1_000_000,
      minSizeUsd: 10,
      perBlockNotionalCapSats: 25_000_000,
      heartbeatSec: 6 * HOUR, // V13: largest observed feed gap 15,215 s
      graceSec: HOUR,
      gapBandBps: 500,
    },
  },
  oracle: {
    maxDeviationBps: { btc: b(100, 10, 1000, "bps"), stock: b(150, 10, 1000, "bps") },
    maxMoveBps: { btc: b(1000, 100, 5000, "bps"), stock: b(2000, 100, 5000, "bps") },
    maxCloseStalenessSec: { btc: b(HOUR, 60, 24 * HOUR, "s") },
    sequencerGraceSec: b(HOUR, 60, 24 * HOUR, "s"),
    gapFreshRounds: 2,
  },
  governor: {
    timelockSec: b(48 * HOUR, 24 * HOUR, 30 * DAY, "s"),
    bridgeUnpauseTimelockSec: b(24 * HOUR, 1 * HOUR, 30 * DAY, "s"),
  },
  pq: {
    slhDsaGasBudget: 3_000_000, // V27 threshold
  },
  token: {
    unstakeCooldownSec: 7 * DAY,
    buybackMaxSlippageBps: b(200, 10, 1000, "bps"),
    feeRouterSplitStakingBps: b(5000, 0, 10_000, "bps"),
  },
} as const;

export function withinBounds(x: Bounded): boolean {
  return x.value >= x.min && x.value <= x.max;
}
