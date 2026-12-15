// The custody descriptor the browser derives deposit addresses from (section 6.2): three public
// extended keys and the threshold. It is published with the deployment, in the `custody` field of
// deployments/<chainId>.json (the same keys the btc-watcher operator uses, CUSTODY_XPUBS). Only public
// keys are accepted; an extended private key is refused. Fingerprints are computed here, never trusted.
import { z } from "zod";
import { xpubFingerprint } from "@sablehood/btc";
import { RAW_DEPLOYMENTS } from "@/generated/deployments";
import { env } from "@/lib/env";

const xpub = z.string().regex(/^[tx]pub[1-9A-HJ-NP-Za-km-z]{100,112}$/);

const custodySchema = z.object({
  threshold: z.number().int().min(1).max(3),
  xpubs: z.tuple([xpub, xpub, xpub]),
  /** role descriptions per key, in xpub order; names only when they have been published */
  roles: z.array(z.string().min(1).max(120)).max(3).optional(),
  sourceUrl: z.string().url().optional(),
  asOf: z.string().optional(),
});

export interface CustodyKey {
  xpub: string;
  fingerprint: string;
  role: string | null;
}

export interface Custody {
  threshold: number;
  keys: [CustodyKey, CustodyKey, CustodyKey];
  xpubs: [string, string, string];
  /** output descriptor for deposit index i: wsh(sortedmulti(m, [fp]xpub/0/*, ...)) */
  descriptor: string;
  sourceUrl: string | null;
  asOf: string | null;
}

export type CustodyResult = { status: "published"; custody: Custody } | { status: "absent" } | { status: "invalid"; error: string };

export function parseCustody(raw: unknown): CustodyResult {
  if (!raw || typeof raw !== "object" || !("custody" in raw) || (raw as { custody?: unknown }).custody === undefined) return { status: "absent" };
  const r = custodySchema.safeParse((raw as { custody: unknown }).custody);
  if (!r.success) return { status: "invalid", error: r.error.issues.map((i) => `${i.path.join(".") || "custody"}: ${i.message}`).join("; ") };
  try {
    const keys = r.data.xpubs.map((x, i) => ({ xpub: x, fingerprint: xpubFingerprint(x), role: r.data.roles?.[i] ?? null })) as Custody["keys"];
    const descriptor = `wsh(sortedmulti(${r.data.threshold},${keys.map((k) => `[${k.fingerprint}]${k.xpub}/0/*`).join(",")}))`;
    return {
      status: "published",
      custody: { threshold: r.data.threshold, keys, xpubs: r.data.xpubs, descriptor, sourceUrl: r.data.sourceUrl ?? null, asOf: r.data.asOf ?? null },
    };
  } catch (e) {
    return { status: "invalid", error: e instanceof Error ? e.message : String(e) };
  }
}

/** Custody descriptor for the active chain, read from the bundled deployment file. */
export function activeCustody(chainId: number = env.NEXT_PUBLIC_CHAIN_ID): CustodyResult {
  return parseCustody(RAW_DEPLOYMENTS[String(chainId)]);
}
