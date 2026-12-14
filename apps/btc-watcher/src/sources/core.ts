// Bitcoin Core JSON-RPC source (BITCOIN_RPC_URL / _USER / _PASSWORD).
// Needs: getblockchaininfo, getblockhash, getblockheader, getblock, getrawtransaction (with blockhash,
// so -txindex is not required while the block is available), scantxoutset (works on pruned nodes).
import { SourceError, btcToSats, normHex, type BtcSource, type Tip, type Utxo } from "./types";

export interface CoreOptions {
  url: string;
  user?: string;
  password?: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

export class BitcoinCoreSource implements BtcSource {
  readonly name = "core";
  private id = 0;
  constructor(private readonly o: CoreOptions) {}

  async call<T>(method: string, params: unknown[] = []): Promise<T> {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (this.o.user !== undefined) {
      headers.authorization = `Basic ${Buffer.from(`${this.o.user}:${this.o.password ?? ""}`).toString("base64")}`;
    }
    let res: Response;
    try {
      res = await (this.o.fetch ?? fetch)(this.o.url, {
        method: "POST",
        headers,
        body: JSON.stringify({ jsonrpc: "1.0", id: ++this.id, method, params }),
        signal: AbortSignal.timeout(this.o.timeoutMs ?? 30_000),
      });
    } catch (e) {
      throw new SourceError(this.name, `${method}: ${(e as Error).message}`);
    }
    const text = await res.text();
    let body: { result?: T; error?: { code: number; message: string } | null };
    try {
      body = JSON.parse(text);
    } catch {
      throw new SourceError(this.name, `${method}: HTTP ${res.status}`);
    }
    if (body.error) throw new SourceError(this.name, `${method}: ${body.error.message} (${body.error.code})`);
    if (!res.ok) throw new SourceError(this.name, `${method}: HTTP ${res.status}`);
    return body.result as T;
  }

  async tip(): Promise<Tip> {
    const info = await this.call<{ blocks: number; bestblockhash: string }>("getblockchaininfo");
    return { height: info.blocks, hash: normHex(info.bestblockhash) };
  }

  async chainName(): Promise<string> {
    return (await this.call<{ chain: string }>("getblockchaininfo")).chain;
  }

  async blockHash(height: number): Promise<string> {
    return normHex(await this.call<string>("getblockhash", [height]));
  }

  async header(hash: string): Promise<string> {
    return normHex(await this.call<string>("getblockheader", [hash, false]));
  }

  async txids(hash: string): Promise<string[]> {
    const b = await this.call<{ tx: string[] }>("getblock", [hash, 1]);
    return b.tx.map(normHex);
  }

  async rawTx(txid: string, blockHash?: string): Promise<string> {
    const params: unknown[] = blockHash ? [txid, false, blockHash] : [txid, false];
    return normHex(await this.call<string>("getrawtransaction", params));
  }

  async utxos(scripts: string[]): Promise<{ tip: Tip; utxos: Utxo[] }> {
    if (!scripts.length) return { tip: await this.tip(), utxos: [] };
    const r = await this.call<{
      success: boolean;
      height: number;
      bestblock: string;
      unspents: { txid: string; vout: number; scriptPubKey: string; amount: number; height: number }[];
    }>("scantxoutset", ["start", scripts.map((s) => `raw(${normHex(s)})`)]);
    if (!r.success) throw new SourceError(this.name, "scantxoutset did not complete");
    return {
      tip: { height: r.height, hash: normHex(r.bestblock) },
      utxos: r.unspents.map((u) => ({
        txid: normHex(u.txid),
        vout: u.vout,
        valueSats: btcToSats(u.amount),
        script: normHex(u.scriptPubKey),
        height: u.height,
      })),
    };
  }
}
