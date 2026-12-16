import { SableRiskConfigAbi } from "@sablehood/abi";
import { decodeFunctionData, hexToString, type Hex } from "viem";
import type { GovernorCall } from "@/lib/deployments";

/**
 * Market parameters of a listing call the deploy recorded (`SableRiskConfig.addMarket`), decoded from its calldata so
 * the trade page can show what governance would list, byte for byte. Oracle feed addresses are deliberately not
 * returned: this build has not verified them, and the page does not show unverified feeds.
 */
export interface ListingSpec {
  call: GovernorCall;
  name: string;
  feeBps: bigint;
  maxLeverageX: bigint;
  mmrBps: bigint;
  /** Sizes in USD with 18 decimals. */
  oiCapLong: bigint;
  oiCapShort: bigint;
  minSize: bigint;
  perBlockNotionalCapSats: bigint;
  heartbeatSec: bigint;
  maxDeviationBps: bigint;
}

interface RawParams {
  feeBps: bigint;
  maxLeverageX: bigint;
  mmrBps: bigint;
  maxDeviationBps: bigint;
  heartbeatSec: bigint;
  oiCapLong: bigint;
  oiCapShort: bigint;
  minSize: bigint;
  perBlockNotionalCapSats: bigint;
}

/** The recorded `addMarket` call for `market`, decoded; null when the record has none or it does not decode. */
export function listingSpec(calls: GovernorCall[], market: string): ListingSpec | null {
  for (const call of calls) {
    try {
      const d = decodeFunctionData({ abi: SableRiskConfigAbi, data: call.data });
      if (d.functionName !== "addMarket") continue;
      const [rawName, p] = d.args as unknown as readonly [Hex, RawParams];
      const name = hexToString(rawName, { size: 32 }).replace(/\0+$/, "");
      if (name !== market) continue;
      return {
        call,
        name,
        feeBps: p.feeBps,
        maxLeverageX: p.maxLeverageX,
        mmrBps: p.mmrBps,
        oiCapLong: p.oiCapLong,
        oiCapShort: p.oiCapShort,
        minSize: p.minSize,
        perBlockNotionalCapSats: p.perBlockNotionalCapSats,
        heartbeatSec: p.heartbeatSec,
        maxDeviationBps: p.maxDeviationBps,
      };
    } catch {
      // not a SableRiskConfig call
    }
  }
  return null;
}
