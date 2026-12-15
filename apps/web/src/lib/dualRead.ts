import { createPublicClient, http, type PublicClient } from "viem";
import { activeChain } from "./viemChains";
import { rpcEndpoints, type RpcEndpoint } from "./env";

// Security-relevant reads (vault bitmap, root, exit state, bridge health, registered script, exposure)
// go to the chain directly through two independent RPCs (section 12). Both are read at the same block
// (the lower of the two heads) so ordinary propagation lag does not look like disagreement.

export interface ReadSource {
  label: string;
  url: string;
  client: Pick<PublicClient, "getBlockNumber">;
}

export type DualReadResult<T> =
  | { status: "agree"; value: T; blockNumber: bigint; sources: string[] }
  | { status: "disagree"; values: { label: string; value: T }[]; blockNumber: bigint }
  | { status: "single"; value: T; blockNumber: bigint; sources: string[]; failed: { label: string; error: string }[] }
  | { status: "unavailable"; errors: { label: string; error: string }[] };

/** Signing is allowed only when two sources were read and agree. */
export function canSign(r: DualReadResult<unknown>): boolean {
  return r.status === "agree";
}

const clients = new Map<string, PublicClient>();
function clientFor(url: string): PublicClient {
  let c = clients.get(url);
  if (!c) {
    // cacheTime 0: every dual read pins the current head, not a block number cached from an earlier poll.
    c = createPublicClient({ chain: activeChain, cacheTime: 0, transport: http(url, { timeout: 8_000, retryCount: 1 }) });
    clients.set(url, c);
  }
  return c;
}

export function defaultSources(endpoints: RpcEndpoint[] = rpcEndpoints()): (ReadSource & { client: PublicClient })[] {
  return endpoints.map((e) => ({ label: e.label, url: e.url, client: clientFor(e.url) }));
}

/** Stable comparison that handles bigint, arrays and plain objects. */
export function stableKey(v: unknown): string {
  return JSON.stringify(v, (_k, x) => {
    if (typeof x === "bigint") return `${x}n`;
    if (typeof x === "string" && /^0x[0-9a-fA-F]*$/.test(x)) return x.toLowerCase();
    if (x && typeof x === "object" && !Array.isArray(x))
      return Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)));
    return x;
  });
}

const errText = (e: unknown) => (e instanceof Error ? e.message.split("\n")[0]! : String(e));

export async function dualRead<T, S extends ReadSource>(
  read: (source: S, blockNumber: bigint) => Promise<T>,
  sources: S[],
): Promise<DualReadResult<T>> {
  const heads = await Promise.allSettled(sources.map((s) => s.client.getBlockNumber()));
  const live: { source: S; head: bigint }[] = [];
  const errors: { label: string; error: string }[] = [];
  heads.forEach((h, i) => {
    if (h.status === "fulfilled") live.push({ source: sources[i]!, head: h.value });
    else errors.push({ label: sources[i]!.label, error: errText(h.reason) });
  });
  if (live.length === 0) return { status: "unavailable", errors };

  const blockNumber = live.reduce((m, l) => (l.head < m ? l.head : m), live[0]!.head);
  const results = await Promise.allSettled(live.map((l) => read(l.source, blockNumber)));
  const ok: { label: string; value: T }[] = [];
  results.forEach((r, i) => {
    if (r.status === "fulfilled") ok.push({ label: live[i]!.source.label, value: r.value });
    else errors.push({ label: live[i]!.source.label, error: errText(r.reason) });
  });
  if (ok.length === 0) return { status: "unavailable", errors };
  if (ok.length === 1) {
    return { status: "single", value: ok[0]!.value, blockNumber, sources: [ok[0]!.label], failed: errors };
  }
  const first = stableKey(ok[0]!.value);
  if (ok.every((o) => stableKey(o.value) === first)) {
    return { status: "agree", value: ok[0]!.value, blockNumber, sources: ok.map((o) => o.label) };
  }
  return { status: "disagree", values: ok, blockNumber };
}
