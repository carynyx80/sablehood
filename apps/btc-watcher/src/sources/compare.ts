// Two-source agreement. Every piece of evidence that leads to a proof or an attestation must be identical
// from both sources; any difference means "no proof" and an alert in status.
import { bytesToHex, hexToBytes, merkleProof, merkleRoot, parseHeader, parseTx, sha256d, stripWitness } from "@sablehood/btc";
import { normHex, toInternal, type BtcSource, type Tip, type Utxo } from "./types";

export const utxoId = (u: Pick<Utxo, "txid" | "vout">) => `${u.txid}:${u.vout}`;

export interface UtxoDiff {
  agree: boolean;
  onlyA: Utxo[];
  onlyB: Utxo[];
  /** same outpoint, different value / script / height */
  mismatched: { a: Utxo; b: Utxo }[];
}

export function compareUtxos(a: Utxo[], b: Utxo[]): UtxoDiff {
  const mb = new Map(b.map((u) => [utxoId(u), u]));
  const ma = new Map(a.map((u) => [utxoId(u), u]));
  const onlyA = a.filter((u) => !mb.has(utxoId(u)));
  const onlyB = b.filter((u) => !ma.has(utxoId(u)));
  const mismatched: { a: Utxo; b: Utxo }[] = [];
  for (const u of a) {
    const v = mb.get(utxoId(u));
    if (v && (v.valueSats !== u.valueSats || v.script !== u.script || v.height !== u.height)) mismatched.push({ a: u, b: v });
  }
  return { agree: !onlyA.length && !onlyB.length && !mismatched.length, onlyA, onlyB, mismatched };
}

/** UTXOs with at least `minConf` confirmations at `tip`. */
export const confirmed = (utxos: Utxo[], tip: Tip, minConf: number) => utxos.filter((u) => u.height > 0 && tip.height - u.height + 1 >= minConf);

export type TwoSourceUtxos =
  | { agree: true; tip: Tip; utxos: Utxo[] }
  | { agree: false; reason: string; tipA?: Tip; tipB?: Tip; diff?: UtxoDiff };

/** Read the confirmed UTXOs of `scripts` from both sources at the same tip and compare. */
export async function twoSourceUtxos(a: BtcSource, b: BtcSource, scripts: string[], minConf: number, attempts = 3): Promise<TwoSourceUtxos> {
  let last: TwoSourceUtxos = { agree: false, reason: "no attempt" };
  for (let i = 0; i < attempts; i++) {
    const [ra, rb] = await Promise.all([a.utxos(scripts), b.utxos(scripts)]);
    if (ra.tip.hash !== rb.tip.hash) {
      last = { agree: false, reason: "sources are at different tips", tipA: ra.tip, tipB: rb.tip };
      continue; // a block arrived between the reads; try again
    }
    const ca = confirmed(ra.utxos, ra.tip, minConf);
    const cb = confirmed(rb.utxos, rb.tip, minConf);
    const diff = compareUtxos(ca, cb);
    if (!diff.agree) return { agree: false, reason: "UTXO sets differ", tipA: ra.tip, tipB: rb.tip, diff };
    return { agree: true, tip: ra.tip, utxos: ca };
  }
  return last;
}

export interface AgreedBlock {
  height: number;
  hashDisplay: string;
  hashInternal: `0x${string}`;
  headerHex: string;
  prevInternal: `0x${string}`;
  merkleRootInternal: `0x${string}`;
}

/** The block at `height` as both sources see it, or null with a reason when they differ. */
export async function agreedBlockAt(a: BtcSource, b: BtcSource, height: number): Promise<{ block: AgreedBlock | null; reason?: string }> {
  const [ha, hb] = await Promise.all([a.blockHash(height), b.blockHash(height)]);
  if (ha !== hb) return { block: null, reason: `hash at ${height} differs` };
  const [xa, xb] = await Promise.all([a.header(ha), b.header(hb)]);
  if (xa !== xb) return { block: null, reason: `header at ${height} differs` };
  const raw = hexToBytes(xa);
  const parsed = parseHeader(raw);
  if (`0x${bytesToHex(parsed.hash)}` !== toInternal(ha)) return { block: null, reason: `header at ${height} does not hash to its id` };
  return {
    block: {
      height,
      hashDisplay: ha,
      hashInternal: toInternal(ha),
      headerHex: xa,
      prevInternal: `0x${bytesToHex(parsed.prevHash)}`,
      merkleRootInternal: `0x${bytesToHex(parsed.merkleRoot)}`,
    },
  };
}

export interface AgreedInclusion {
  rawTx: `0x${string}`; // stripped serialization
  txIndex: number;
  proof: `0x${string}`[]; // internal order
  blockHashInternal: `0x${string}`;
}

/**
 * The stripped transaction `txid` (display order) confirmed in `blockHash`, only if both sources return the same
 * stripped bytes, they parse, and they hash to the txid. Returns 0x-hex.
 */
export async function agreedRawTx(a: BtcSource, b: BtcSource, txid: string, blockHash: string): Promise<{ ok: true; value: `0x${string}` } | { ok: false; reason: string }> {
  txid = normHex(txid);
  blockHash = normHex(blockHash);
  const [ra, rb] = await Promise.all([a.rawTx(txid, blockHash), b.rawTx(txid, blockHash)]);
  const sa = stripWitness(hexToBytes(ra));
  const sb = stripWitness(hexToBytes(rb));
  if (bytesToHex(sa) !== bytesToHex(sb)) return { ok: false, reason: "transaction bytes differ between sources" };
  try {
    parseTx(sa);
  } catch (e) {
    return { ok: false, reason: `transaction does not parse: ${(e as Error).message}` };
  }
  if (`0x${bytesToHex(sha256d(sa))}` !== toInternal(txid)) return { ok: false, reason: "transaction does not hash to its txid" };
  return { ok: true, value: `0x${bytesToHex(sa)}` };
}

/**
 * Evidence that `txid` is in block `blockHash` (both display order), built only if both sources return
 * the same stripped transaction, the same txid list and the same header, and the txid list hashes to the
 * header's Merkle root.
 */
export async function agreedInclusion(a: BtcSource, b: BtcSource, txid: string, blockHash: string): Promise<{ ok: true; value: AgreedInclusion } | { ok: false; reason: string }> {
  txid = normHex(txid);
  blockHash = normHex(blockHash);
  const raw = await agreedRawTx(a, b, txid, blockHash);
  if (!raw.ok) return raw;
  const sa = hexToBytes(raw.value);
  const [ta, tb] = await Promise.all([a.txids(blockHash), b.txids(blockHash)]);
  if (ta.length !== tb.length || ta.some((x, i) => x !== tb[i])) return { ok: false, reason: "block txid lists differ between sources" };
  const [xa, xb] = await Promise.all([a.header(blockHash), b.header(blockHash)]);
  if (xa !== xb) return { ok: false, reason: "block headers differ between sources" };
  const internal = ta.map((x) => hexToBytes(toInternal(x)));
  const header = parseHeader(hexToBytes(xa));
  if (bytesToHex(merkleRoot(internal)) !== bytesToHex(header.merkleRoot)) return { ok: false, reason: "txid list does not match the header's Merkle root" };
  const txIndex = ta.indexOf(txid);
  if (txIndex < 0) return { ok: false, reason: "transaction is not in the block" };
  return {
    ok: true,
    value: {
      rawTx: `0x${bytesToHex(sa)}`,
      txIndex,
      proof: merkleProof(internal, txIndex).map((p) => `0x${bytesToHex(p)}` as `0x${string}`),
      blockHashInternal: toInternal(blockHash),
    },
  };
}
