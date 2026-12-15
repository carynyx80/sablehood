// Whether this build may call Pons on the active network. The Pons factory, its launch-and-buy router and the BTC
// pair token must be verified in the shared config, and our LaunchRegistry must be deployed, before any launch or
// listing read is attempted. Pons' token-page URL is only an outbound link: until it is verified it is not shown.
import type { PonsDeployment } from "@/config";

type Address = `0x${string}`;

export type LaunchpadAvailability =
  | {
      ok: true;
      factory: Address;
      launchAndBuy: Address;
      /** The BTC ERC-20 every launch is paired with (Pons `pairToken`). */
      btc: Address;
      registry: Address;
      registryBlock: bigint;
      /** Pons' token page base URL, or null while unverified (the link is then hidden). */
      tokenPageBase: string | null;
      protocol: string;
    }
  | { ok: false; reason: "no-pons" | "unverified" | "no-registry"; pons: PonsDeployment | null };

export function launchpadAvailability(
  pons: PonsDeployment | null | undefined,
  registry: { address: Address; block?: string } | null | undefined,
): LaunchpadAvailability {
  if (!pons) return { ok: false, reason: "no-pons", pons: null };
  if (!pons.factory.verified || !pons.launchAndBuy.verified || !pons.btcPair.verified)
    return { ok: false, reason: "unverified", pons };
  if (!registry) return { ok: false, reason: "no-registry", pons };
  return {
    ok: true,
    factory: pons.factory.value,
    launchAndBuy: pons.launchAndBuy.value,
    btc: pons.btcPair.value,
    registry: registry.address,
    registryBlock: registry.block && /^\d+$/.test(registry.block) ? BigInt(registry.block) : 0n,
    tokenPageBase: pons.tokenPageBase.verified ? pons.tokenPageBase.value.replace(/\/$/, "") : null,
    protocol: pons.protocol,
  };
}

export function ponsTokenUrl(base: string, token: string): string {
  return `${base.replace(/\/$/, "")}/${token}`;
}
