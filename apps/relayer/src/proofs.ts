// Local re-verification of Bitcoin inclusion proofs before spending gas. The contracts check all of this
// again; these checks only stop the relayer from submitting obviously bad data.
import { bytesToHex, hexToBytes, merkleVerify, parseTx, sha256d } from "@sablehold/btc";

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
