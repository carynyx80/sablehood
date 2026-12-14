// Esplora-style REST source (BTC_SECOND_SOURCE_URL), e.g. a self-hosted electrs/esplora instance.
// Endpoints: /blocks/tip/height, /blocks/tip/hash, /block-height/:h, /block/:hash/header,
// /block/:hash/txids, /tx/:txid/hex, /tx/:txid, /scripthash/:hash/utxo, /scripthash/:hash/txs.
import { sha256 } from "@sablehold/btc";
import { SourceError, normHex, type BtcSource, type Tip, type Utxo } from "./types";

export interface EsploraTx {
  txid: string;
  vin: { txid: string; vout: number; prevout?: { scriptpubkey: string; value: number } | null }[];
  vout: { scriptpubkey: string; value: number }[];
  status: { confirmed: boolean; block_height?: number; block_hash?: string };
}

/** Electrum-style script hash: sha256(scriptPubKey), byte-reversed hex. */
export function electrumScriptHash(scriptHex: string): string {
  const bytes = Buffer.from(normHex(scriptHex), "hex");
  return Buffer.from(sha256(bytes)).reverse().toString("hex");
}

export class EsploraSource implements BtcSource {
  readonly name = "second";
  private readonly base: string;
  constructor(base: string, private readonly opts: { timeoutMs?: number; fetch?: typeof fetch } = {}) {
    this.base = base.replace(/\/+$/, "");
  }

  private async get(path: string, kind: "text" | "json" = "text"): Promise<unknown> {
    let res: Response;
    try {
      res = await (this.opts.fetch ?? fetch)(`${this.base}${path}`, { signal: AbortSignal.timeout(this.opts.timeoutMs ?? 30_000) });
    } catch (e) {
      throw new SourceError(this.name, `${path.split("/")[1]}: ${(e as Error).message}`);
    }
    // never echo the path: it can contain a user's script hash
    if (!res.ok) throw new SourceError(this.name, `${path.split("/")[1]}: HTTP ${res.status}`);
    return kind === "json" ? res.json() : (await res.text()).trim();
  }

  async tip(): Promise<Tip> {
    const [h, hash] = await Promise.all([this.get("/blocks/tip/height"), this.get("/blocks/tip/hash")]);
    return { height: Number(h), hash: normHex(String(hash)) };
  }

  async blockHash(height: number): Promise<string> {
    return normHex(String(await this.get(`/block-height/${height}`)));
  }

  async header(hash: string): Promise<string> {
    return normHex(String(await this.get(`/block/${hash}/header`)));
  }

  async txids(hash: string): Promise<string[]> {
    return ((await this.get(`/block/${hash}/txids`, "json")) as string[]).map(normHex);
  }

  async rawTx(txid: string): Promise<string> {
    return normHex(String(await this.get(`/tx/${txid}/hex`)));
  }

  async tx(txid: string): Promise<EsploraTx> {
    return (await this.get(`/tx/${txid}`, "json")) as EsploraTx;
  }

  /** Confirmed and mempool transactions touching a script (newest first, first page). */
  async scriptTxs(scriptHex: string): Promise<EsploraTx[]> {
    return (await this.get(`/scripthash/${electrumScriptHash(scriptHex)}/txs`, "json")) as EsploraTx[];
  }

  async utxos(scripts: string[]): Promise<{ tip: Tip; utxos: Utxo[] }> {
    const tip = await this.tip();
    const out: Utxo[] = [];
    for (const s of scripts) {
      const list = (await this.get(`/scripthash/${electrumScriptHash(s)}/utxo`, "json")) as {
        txid: string;
        vout: number;
        value: number;
        status: { confirmed: boolean; block_height?: number };
      }[];
      for (const u of list) {
        if (!u.status.confirmed || u.status.block_height === undefined) continue;
        out.push({ txid: normHex(u.txid), vout: u.vout, valueSats: BigInt(u.value), script: normHex(s), height: u.status.block_height });
      }
    }
    const after = await this.tip();
    if (after.hash !== tip.hash) throw new SourceError(this.name, "tip moved during UTXO scan");
    return { tip, utxos: out };
  }
}
