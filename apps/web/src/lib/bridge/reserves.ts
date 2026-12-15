// Client-side reserve checks (section 6.3, docs/reserves-root.md). The root definition itself comes from
// @sablehood/reserves/root, the single implementation the reserves job and the api also use. On top of it:
// parsing a published UTXO list, an inclusion proof for one UTXO, and verifying that proof against the
// root read from ReserveLedger. A matching root shows the list is the one the reserves job attested;
// whether each output exists and is unspent on Bitcoin is checked at the explorers, not here.
import { concat, keccak256, toBytes, type Hex } from "viem";
import { z } from "zod";
import { sortUtxos, totalSats, utxoLeaf, utxoSetRoot, type ReserveUtxo } from "@sablehood/reserves/root";

export { totalSats, utxoLeaf, utxoSetRoot, type ReserveUtxo };

const utxoSchema = z.object({
  txid: z.string().regex(/^(0x)?[0-9a-fA-F]{64}$/),
  vout: z.number().int().min(0).max(0xffffffff),
  valueSats: z.union([z.string().regex(/^\d{1,16}$/), z.number().int().nonnegative()]),
  script: z.string().regex(/^(0x)?([0-9a-fA-F]{2})+$/),
  height: z.number().int().nonnegative().optional(),
});
export type PublishedUtxo = z.infer<typeof utxoSchema>;

/** Accepts the api's snapshot.utxos array, or an object with a `utxos` array, as JSON text or a value. */
export function parseUtxoList(input: unknown): { ok: true; utxos: PublishedUtxo[] } | { ok: false; error: string } {
  let v = input;
  if (typeof v === "string") {
    try {
      v = JSON.parse(v);
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : "not JSON" };
    }
  }
  if (v && typeof v === "object" && !Array.isArray(v) && "utxos" in v) v = (v as { utxos: unknown }).utxos;
  if (v && typeof v === "object" && !Array.isArray(v) && "snapshot" in v) v = (v as { snapshot?: { utxos?: unknown } }).snapshot?.utxos;
  const r = z.array(utxoSchema).max(100_000).safeParse(v);
  if (!r.success) return { ok: false, error: r.error.issues.slice(0, 3).map((i) => `${i.path.join(".") || "list"}: ${i.message}`).join("; ") };
  try {
    sortUtxos(r.data);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  return { ok: true, utxos: r.data };
}

export interface ProofStep {
  /** which side the sibling sits on */
  side: "left" | "right";
  hash: Hex;
}

const node = (l: Hex, r: Hex) => keccak256(concat([Uint8Array.of(0x01), toBytes(l), toBytes(r)]));
const clean = (h: string) => h.toLowerCase().replace(/^0x/, "");

/** Position of an outpoint in canonical order, or -1. */
export function findUtxo(utxos: readonly ReserveUtxo[], txid: string, vout: number): number {
  return sortUtxos(utxos).findIndex((u) => clean(u.txid) === clean(txid) && u.vout === vout);
}

/** Sibling path from the leaf at `index` (canonical order) to the root. A promoted odd node adds no step. */
export function utxoProof(utxos: readonly ReserveUtxo[], index: number): ProofStep[] {
  let level: Hex[] = sortUtxos(utxos).map(utxoLeaf);
  if (index < 0 || index >= level.length) throw new RangeError("index out of range");
  const steps: ProofStep[] = [];
  let i = index;
  while (level.length > 1) {
    const sib = i % 2 === 0 ? i + 1 : i - 1;
    if (sib < level.length) steps.push({ side: i % 2 === 0 ? "right" : "left", hash: level[sib]! });
    const next: Hex[] = [];
    for (let k = 0; k < level.length; k += 2) next.push(level[k + 1] === undefined ? level[k]! : node(level[k]!, level[k + 1]!));
    level = next;
    i = Math.floor(i / 2);
  }
  return steps;
}

/** Fold a proof from a leaf; true when it ends at `root`. Independent of the list it was built from. */
export function verifyUtxoProof(leaf: Hex, steps: readonly ProofStep[], root: string): boolean {
  let h = leaf;
  for (const s of steps) h = s.side === "right" ? node(h, s.hash) : node(s.hash, h);
  return h.toLowerCase() === root.toLowerCase();
}

export type InclusionResult =
  | { status: "not-in-list" }
  | { status: "fields-differ"; listed: PublishedUtxo }
  | { status: "included"; leaf: Hex; steps: ProofStep[]; provesAgainstChain: boolean; listed: PublishedUtxo };

/**
 * Inclusion check for one outpoint: find it in the published list, check the optional value/script the
 * user expects, build the proof and verify it against the root read on-chain.
 */
export function checkInclusion(
  utxos: readonly PublishedUtxo[],
  query: { txid: string; vout: number; valueSats?: bigint; script?: string },
  onChainRoot: string,
): InclusionResult {
  const sorted = sortUtxos(utxos);
  const index = sorted.findIndex((u) => clean(u.txid) === clean(query.txid) && u.vout === query.vout);
  if (index < 0) return { status: "not-in-list" };
  const listed = sorted[index]!;
  if ((query.valueSats !== undefined && BigInt(listed.valueSats) !== query.valueSats) || (query.script !== undefined && clean(query.script) !== clean(listed.script)))
    return { status: "fields-differ", listed };
  const leaf = utxoLeaf(listed);
  const steps = utxoProof(sorted, index);
  return { status: "included", leaf, steps, provesAgainstChain: verifyUtxoProof(leaf, steps, onChainRoot), listed };
}

/** Recompute root and total from a list and compare with the on-chain attestation. */
export function compareWithAttestation(utxos: readonly PublishedUtxo[], att: { totalSats: bigint; utxoSetRoot: string }) {
  const root = utxoSetRoot(utxos);
  const total = totalSats(utxos);
  return { root, total, rootMatches: root.toLowerCase() === att.utxoSetRoot.toLowerCase(), totalMatches: total === att.totalSats };
}
