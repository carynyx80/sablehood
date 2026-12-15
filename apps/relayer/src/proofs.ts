// Local re-verification of Bitcoin inclusion proofs before spending gas. The contracts check all of this
// again; these checks only stop the relayer from submitting obviously bad data.
import { bytesToHex, hexToBytes, merkleVerify, parseTx, sha256d } from "@sablehood/btc";

const strip = (h: string) => h.toLowerCase().replace(/^0x/, "");

export interface InclusionInput {
  rawTx: string; // stripped serialization
  merkleProof: string[]; // internal byte order
  txIndex: number;
  merkleRoot: string; // from the relay contract (internal order)
}

export function verifyInclusion(i: InclusionInput): { ok: true; txid: string } | { ok: false; reason: string } {
  let raw: Uint8Array;
  try {
    raw = hexToBytes(strip(i.rawTx));
  } catch {
    return { ok: false, reason: "rawTx is not hex" };
  }
  if (raw.length === 64) return { ok: false, reason: "64-byte transaction" };
  if (i.merkleProof.length > 24) return { ok: false, reason: "proof too long" };
  try {
    parseTx(raw);
  } catch (e) {
    return { ok: false, reason: `unparseable tx: ${(e as Error).message}` };
  }
  const txid = sha256d(raw);
  const ok = merkleVerify(txid, i.merkleProof.map((p) => hexToBytes(strip(p))), i.txIndex, hexToBytes(strip(i.merkleRoot)));
  return ok ? { ok: true, txid: `0x${bytesToHex(txid)}` } : { ok: false, reason: "Merkle proof does not match the relay's merkle root" };
}

/** Output `vout` of `rawTx` must be P2WSH (0x0020 ‖ scriptHash). */
export function outputPaysScriptHash(rawTx: string, vout: number, scriptHash: string): boolean {
  const tx = parseTx(hexToBytes(strip(rawTx)));
  const o = tx.outputs[vout];
  return !!o && bytesToHex(o.script) === `0020${strip(scriptHash)}`;
}

export const MAX_PREV_TXS = 64; // SableBridge.MAX_PREV_TXS

/**
 * provePayout / proveRefund require every input of the Bitcoin tx to spend an output of one of `prevTxs`
 * (matched by txid = sha256d(stripped bytes)) whose script is a reserve script. This resolves the scripts the
 * tx spends, in input order, or says why the contract would reject the evidence (BadPrevTxCount /
 * PrevTxMissing / InputNotReserve for a missing output). Whether each script is a reserve script is the
 * caller's lookup (registered deposit P2WSH or declared ReserveLedger script).
 */
export function spentScripts(rawTx: string, prevTxs: readonly string[]): { ok: true; scripts: string[] } | { ok: false; reason: string } {
  if (prevTxs.length === 0 || prevTxs.length > MAX_PREV_TXS) return { ok: false, reason: `${prevTxs.length} previous txs (1..${MAX_PREV_TXS})` };
  let tx, prev;
  try {
    tx = parseTx(hexToBytes(strip(rawTx)));
    prev = new Map(prevTxs.map((p) => {
      const t = parseTx(hexToBytes(strip(p)));
      return [bytesToHex(t.txid), t] as const;
    }));
  } catch (e) {
    return { ok: false, reason: `unparseable tx: ${(e as Error).message}` };
  }
  const scripts: string[] = [];
  for (const [i, inp] of tx.inputs.entries()) {
    const p = prev.get(bytesToHex(inp.prevTxid));
    if (!p) return { ok: false, reason: `input ${i}: previous tx not supplied` };
    const o = p.outputs[inp.prevVout];
    if (!o) return { ok: false, reason: `input ${i}: previous tx has no output ${inp.prevVout}` };
    scripts.push(bytesToHex(o.script));
  }
  return { ok: true, scripts };
}

/** `0x0020 ‖ h` → h (hex, no prefix), else null. */
export function p2wshHash(script: string): string | null {
  const s = strip(script);
  return s.length === 68 && s.startsWith("0020") ? s.slice(4) : null;
}
