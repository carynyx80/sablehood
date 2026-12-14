// custody CLI. OFFLINE except `fetch` (read-only RPC). Never deployed; holds no keys.
//
//   custody fetch --rpc <url> --bridge <addr> --ledger <addr> --registry <addr> --from-block <n> --out pending.json
//   custody build --pending pending.json --utxos utxos.json --change <reserve script hex> --fee-rate <sat/vB>
//                 [--ids 3,4,5] [--network mainnet] [--max-fee-rate 200] --out payout   (writes payout.psbt + payout.plan.json)
//   custody check --pending pending.json --utxos utxos.json --psbt payout.psbt --plan payout.plan.json [--network mainnet]
//
// `check` must be run by every signer on the exact PSBT presented for signing; it exits 1 on any refusal.
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import type { Address } from "viem";
import type { BtcNetwork } from "@sablehold/btc";
import { buildPayout } from "./build";
import { checkPayoutPsbt } from "./check";
import { fetchPending } from "./fetch";
import { PayoutPlan, PendingFile, Refusal, UtxoFile } from "./types";

const json = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x), 2);
const readJson = (p: string) => JSON.parse(readFileSync(p, "utf8"));
const readPsbt = (p: string) => {
  const raw = readFileSync(p, "utf8").trim();
  return /^[0-9a-fA-F]+$/.test(raw) ? Uint8Array.from(Buffer.from(raw, "hex")) : Uint8Array.from(Buffer.from(raw, "base64"));
};
const NETWORKS = ["mainnet", "testnet", "signet", "regtest"] as const;

export async function run(argv: string[], out: (s: string) => void = (s) => process.stdout.write(s + "\n")): Promise<number> {
  const [cmd, ...rest] = argv;
  const { values: a } = parseArgs({
    args: rest,
    options: {
      rpc: { type: "string" }, bridge: { type: "string" }, ledger: { type: "string" }, registry: { type: "string" }, "from-block": { type: "string" },
      out: { type: "string" }, pending: { type: "string" }, utxos: { type: "string" }, change: { type: "string" }, "fee-rate": { type: "string" },
      ids: { type: "string" }, network: { type: "string" }, "max-fee-rate": { type: "string" }, psbt: { type: "string" }, plan: { type: "string" },
    },
    strict: true,
  });
  const network = (a.network ?? "mainnet") as BtcNetwork;
  if (!NETWORKS.includes(network as (typeof NETWORKS)[number])) throw new Error("--network must be mainnet|testnet|signet|regtest");
  const maxFeeRateSatVb = a["max-fee-rate"] ? Number(a["max-fee-rate"]) : 500;
  const need = (k: keyof typeof a) => {
    const v = a[k];
    if (!v) throw new Error(`--${k} is required`);
    return v;
  };
  try {
    switch (cmd) {
      case "fetch": {
        const p = await fetchPending({ rpcUrl: need("rpc"), bridge: need("bridge") as Address, ledger: need("ledger") as Address, registry: need("registry") as Address, fromBlock: BigInt(need("from-block")) });
        writeFileSync(need("out"), json(p));
        out(`wrote ${a.out}: ${p.withdrawals.length} pending withdrawals, ${p.reserveScripts.length} reserve scripts at block ${p.blockNumber}`);
        return 0;
      }
      case "build": {
        const pending = PendingFile.parse(readJson(need("pending")));
        const { utxos } = UtxoFile.parse(readJson(need("utxos")));
        const ids = a.ids ? a.ids.split(",").map((x) => Number(x.trim())) : undefined;
        const r = buildPayout(pending, utxos, { network, maxFeeRateSatVb, feeRateSatVb: Number(need("fee-rate")), changeScript: need("change"), ids });
        const base = need("out");
        writeFileSync(`${base}.psbt`, Buffer.from(r.psbt).toString("base64"));
        writeFileSync(`${base}.plan.json`, json(r.plan));
        out(r.summary.text);
        out(`wrote ${base}.psbt (unsigned, base64) and ${base}.plan.json`);
        return 0;
      }
      case "check": {
        const pending = PendingFile.parse(readJson(need("pending")));
        const { utxos } = UtxoFile.parse(readJson(need("utxos")));
        const plan = PayoutPlan.parse(readJson(need("plan")));
        out(checkPayoutPsbt(readPsbt(need("psbt")), pending, utxos, plan, { network, maxFeeRateSatVb }).text);
        return 0;
      }
      default:
        out("usage: custody fetch|build|check (see the header of src/cli.ts)");
        return 2;
    }
  } catch (e) {
    out(e instanceof Refusal ? e.message : `error: ${(e as Error).message}`);
    return 1;
  }
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("/cli.js")) {
  run(process.argv.slice(2)).then((code) => process.exit(code));
}
