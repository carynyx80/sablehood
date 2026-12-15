// Reads from the api service (NEXT_PUBLIC_API_URL, apps/api). The api is an index: what it returns is
// labelled as coming from it, and anything security-relevant (states, amounts, scripts, roots) is read
// again from the chain before it is shown as fact or used to sign. Every failure is a distinct state.
import { z } from "zod";
import { env } from "@/lib/env";

export type ApiResult<T> =
  | { status: "not-configured" }
  | { status: "unreachable"; error: string }
  | { status: "http-error"; httpStatus: number; code: string | null; retryAfterSec: number | null }
  | { status: "bad-shape"; error: string }
  | { status: "ok"; data: T; base: string };

export const apiBase = (url: string | undefined = env.NEXT_PUBLIC_API_URL): string | null => (url ? url.replace(/\/+$/, "") : null);

export async function apiGet<S extends z.ZodTypeAny>(
  path: string,
  schema: S,
  opts: { base?: string | null; fetch?: typeof fetch; timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<ApiResult<z.output<S>>> {
  const base = opts.base === undefined ? apiBase() : opts.base;
  if (!base) return { status: "not-configured" };
  const f = opts.fetch ?? fetch;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 8_000);
  opts.signal?.addEventListener("abort", () => ctrl.abort());
  let res: Response;
  try {
    res = await f(`${base}${path}`, { signal: ctrl.signal, headers: { accept: "application/json" } });
  } catch (e) {
    clearTimeout(timer);
    return { status: "unreachable", error: ctrl.signal.aborted ? "timed out" : e instanceof Error ? e.message : String(e) };
  }
  clearTimeout(timer);
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (!res.ok) {
    const b = (body ?? {}) as { error?: unknown; retryAfterSec?: unknown };
    return {
      status: "http-error",
      httpStatus: res.status,
      code: typeof b.error === "string" ? b.error : null,
      retryAfterSec: typeof b.retryAfterSec === "number" ? b.retryAfterSec : null,
    };
  }
  const r = schema.safeParse(body);
  if (!r.success) return { status: "bad-shape", error: r.error.issues.slice(0, 3).map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ") };
  return { status: "ok", data: r.data, base };
}

const hex = z.string().regex(/^0x[0-9a-fA-F]*$/);
const num = z.union([z.number(), z.string().regex(/^\d+$/)]).transform((v) => BigInt(v));

/** GET /v1/bridge/deposits/:address — observed Bitcoin payments come from the btc-watcher's two sources. */
export const depositsSchema = z.object({
  address: z.string(),
  depositAddress: z.object({ idx: num, scriptHash: hex.nullable() }).passthrough().nullable(),
  deposits: z.array(z.object({ depositId: num, txid: hex, vout: z.number(), sats: num, btcBlockHash: hex, state: z.string(), txHash: hex }).passthrough()),
  observedPayments: z.array(
    z.object({ txid: hex, vout: z.number(), status: z.enum(["mempool", "confirmed"]), btcBlockHash: hex.nullable(), agreed: z.boolean(), firstSeen: z.string() }),
  ),
});
export type DepositsResponse = z.output<typeof depositsSchema>;

/** GET /v1/bridge/withdrawals/:address — used only for the list of ids; each one is re-read on-chain. */
export const withdrawalsSchema = z.object({
  address: z.string(),
  withdrawals: z.array(z.object({ withdrawalId: num, txHash: hex }).passthrough()),
});

/** GET /v1/reserves — the published UTXO list of the latest attestation. */
export const reservesSchema = z.object({
  attestation: z.object({ attestationId: num, btcHeight: num, btcBlockHash: hex, totalSats: num, utxoSetRoot: hex, txHash: hex }).passthrough().nullable(),
  snapshot: z
    .object({
      btcHeight: num,
      btcBlockHash: z.string(),
      totalSats: num,
      utxoSetRoot: hex,
      attestTx: z.string().nullable(),
      utxos: z.array(z.unknown()).nullable(),
    })
    .nullable(),
  reserveScripts: z.array(z.object({ script: hex, descriptor: z.string() }).passthrough()),
  rootVersion: z.number(),
});
export type ReservesResponse = z.output<typeof reservesSchema>;
