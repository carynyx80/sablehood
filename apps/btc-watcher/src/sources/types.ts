// A Bitcoin data source. Two independent implementations (Bitcoin Core JSON-RPC and an Esplora-style
// REST API) are always queried and compared; nothing is proven or attested from one source alone.
//
// Byte order: txids and block hashes are DISPLAY order (as RPCs and explorers print them) at this
// interface. Conversion to the contracts' internal order happens in the callers (see `toInternal`).

export interface Utxo {
  txid: string; // display order, lowercase, no 0x
  vout: number;
  valueSats: bigint;
  script: string; // scriptPubKey hex, lowercase, no 0x
  height: number; // confirmation height
}

export interface Tip {
  height: number;
  hash: string; // display order
}

export interface BtcSource {
  readonly name: string;
  tip(): Promise<Tip>;
  blockHash(height: number): Promise<string>;
  /** 80-byte header, hex */
  header(hash: string): Promise<string>;
  /** txids of the block in order (display order) */
  txids(hash: string): Promise<string[]>;
  /** raw transaction hex (may include witness data; callers strip it) */
  rawTx(txid: string, blockHash?: string): Promise<string>;
  /** confirmed unspent outputs of the given scriptPubKeys, with the tip they were read at */
  utxos(scripts: string[]): Promise<{ tip: Tip; utxos: Utxo[] }>;
}

export class SourceError extends Error {
  constructor(public readonly source: string, message: string) {
    super(`${source}: ${message}`);
    this.name = "SourceError";
  }
}

const HEX = /^[0-9a-f]*$/;
export function normHex(s: string): string {
  const h = s.toLowerCase().replace(/^0x/, "");
  if (!HEX.test(h) || h.length % 2) throw new Error("not hex");
  return h;
}

/** Display-order hash -> internal-order 0x-hex (what the contracts store). */
export function toInternal(display: string): `0x${string}` {
  const h = normHex(display);
  return `0x${h.match(/../g)!.reverse().join("")}`;
}
export function toDisplay(internal: string): string {
  return toInternal(internal).slice(2);
}

/** Exact BTC decimal (as printed by Bitcoin Core) to sats without floating point error. */
export function btcToSats(v: number | string): bigint {
  const s = typeof v === "number" ? v.toFixed(8) : v;
  const m = /^(\d+)(?:\.(\d{0,8}))?$/.exec(s.trim());
  if (!m) throw new Error(`bad BTC amount ${s}`);
  return BigInt(m[1]!) * 100_000_000n + BigInt((m[2] ?? "").padEnd(8, "0"));
}
