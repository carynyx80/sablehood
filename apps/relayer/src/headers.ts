// Header relaying: submit agreed Bitcoin headers (from the btc-watcher's two-source view) that extend the
// relay contract's chain. On a Bitcoin reorg the batch starts from the highest header the relay knows.
import { bytesToHex, hexToBytes, parseHeader, sha256d } from "@sablehood/btc";

export interface ObservedHeader {
  height: number;
  hash: string; // internal byte order, 0x-hex
  headerHex: string; // 80 bytes
  prevHash: string; // internal byte order
  agreed: boolean;
}

export interface HeaderPlan {
  /** height of the relay-known header the batch extends */
  from: number | null;
  headers: ObservedHeader[];
  reason: string;
}

const strip = (h: string) => h.toLowerCase().replace(/^0x/, "");

/** Recompute hash and prev link from the raw header: never trust the stored fields alone. */
export function headerIsConsistent(h: ObservedHeader): boolean {
  const raw = hexToBytes(strip(h.headerHex));
  if (raw.length !== 80) return false;
  const parsed = parseHeader(raw);
  return bytesToHex(sha256d(raw)) === strip(h.hash) && bytesToHex(parsed.prevHash) === strip(h.prevHash);
}

/**
 * Pick the next batch. `observed` must cover heights from below the relay tip upwards (any order).
 * `isKnown` asks the relay whether it stores a header hash.
 */
export async function planHeaderBatch(args: {
  relayTipHeight: number;
  relayTipHash: string;
  observed: ObservedHeader[];
  isKnown: (hash: string) => Promise<boolean>;
  maxBatch: number;
  maxWalkBack?: number;
}): Promise<HeaderPlan> {
  const byHeight = new Map(args.observed.map((h) => [h.height, h]));
  const tip = byHeight.get(args.relayTipHeight);
  let from: number | null = null;
  if (tip && strip(tip.hash) === strip(args.relayTipHash)) from = args.relayTipHeight;
  else {
    const top = Math.min(args.relayTipHeight, Math.max(...args.observed.map((h) => h.height), -1));
    for (let h = top; h >= Math.max(0, top - (args.maxWalkBack ?? 144)); h--) {
      const o = byHeight.get(h);
      if (o && o.agreed && (await args.isKnown(o.hash))) {
        from = h;
        break;
      }
    }
  }
  if (from === null) return { from: null, headers: [], reason: "no observed header is known to the relay" };
  const out: ObservedHeader[] = [];
  let prev = byHeight.get(from)!;
  for (let h = from + 1; out.length < args.maxBatch; h++) {
    const o = byHeight.get(h);
    if (!o) break;
    if (!o.agreed) return { from, headers: out, reason: out.length ? "stopped at a header the sources disagree on" : "sources disagree on the next header" };
    if (strip(o.prevHash) !== strip(prev.hash) || !headerIsConsistent(o)) {
      return { from, headers: out, reason: `inconsistent observed header at ${h}` };
    }
    out.push(o);
    prev = o;
  }
  return { from, headers: out, reason: out.length ? "ok" : "relay is up to date" };
}

export const concatHeaders = (hs: ObservedHeader[]): `0x${string}` => `0x${hs.map((h) => strip(h.headerHex)).join("")}`;
