// Whether this build may call Pons on the active network. Every address must be verified in the shared config,
// and our LaunchRegistry must be deployed, before any launch or listing read is attempted.
import type { PonsDeployment } from "@/config";

type Address = `0x${string}`;

export type LaunchpadAvailability =
  | {
      ok: true;
      factory: Address;
      launchAndBuy: Address;
      registry: Address;
      registryBlock: bigint;
      tokenPageBase: string;
      protocol: string;
    }
  | { ok: false; reason: "no-pons" | "unverified" | "no-registry"; pons: PonsDeployment | null };

export function launchpadAvailability(
  pons: PonsDeployment | null | undefined,
  registry: { address: Address; block?: string } | null | undefined,
): LaunchpadAvailability {
  if (!pons) return { ok: false, reason: "no-pons", pons: null };
  if (!pons.factory.verified || !pons.launchAndBuy.verified || !pons.tokenPageBase.verified)
    return { ok: false, reason: "unverified", pons };
  if (!registry) return { ok: false, reason: "no-registry", pons };
  return {
    ok: true,
    factory: pons.factory.value,
    launchAndBuy: pons.launchAndBuy.value,
    registry: registry.address,
    registryBlock: registry.block && /^\d+$/.test(registry.block) ? BigInt(registry.block) : 0n,
    tokenPageBase: pons.tokenPageBase.value.replace(/\/$/, ""),
    protocol: pons.protocol,
  };
}

export function ponsTokenUrl(base: string, token: string): string {
  return `${base.replace(/\/$/, "")}/${token}`;
}
