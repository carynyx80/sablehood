# $SABLE tokenomics

Allocation numbers are Carynyx's decision. Every field below stays empty until Carynyx fills it in.
Nothing here is a forecast, a rate or a promise.

## Token
| Field | Value |
|---|---|
| Name | |
| Symbol | |
| Decimals | 18 (OpenZeppelin ERC-20 default) |
| Total supply (minted once at deploy, no mint authority) | |
| Initial recipient address | |
| Launch venue [VERIFY venue docs] | |
| Launch date | |

## Allocation
| Bucket | Share of supply | Amount | Vesting / lock | Holder address |
|---|---|---|---|---|
| | | | | |
| | | | | |
| | | | | |

## Protocol fee flow (mechanics, no figures)
1. Core perps charge the full fee in sats; the protocol share goes to SableFeeRouter (FeeCollector recipient).
2. `SableFeeRouter.distribute()` splits it: `stakingBps` to SableStaking, the rest to SableBuyback.
   [DEFAULT] 5,000 bps (50/50), governor-settable within [0, 10,000].
3. SableStaking pays sats to stakers pro-rata. No multipliers, no lockups beyond the [DEFAULT] 7-day unstake
   cooldown, no promised rate. The UI shows only realised distributions by period.
4. SableBuyback swaps sats for $SABLE through a governor-set route at most once per hour, up to a
   governor-set maximum per call, with `minOut` from a TWAP minus a bounded slippage ([DEFAULT] 2%), and burns
   all $SABLE bought. With no route set it holds the sats.
5. Fee rebates: SableRebates, weekly Merkle roots computed from time-weighted $SABLE balance + stake.

## Rebate tiers (empty until set; feature hidden until set)
| Tier | Time-weighted $SABLE (balance + stake) threshold | Rebate % of fees paid |
|---|---|---|
| | | |
| | | |

## Buyback parameters (set at deploy)
| Field | Value |
|---|---|
| `maxAmountPerCall` (sats) | |
| Swap route adapter address | |
| TWAP source address | |
