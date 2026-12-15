// Shape of GET /v1/status from apps/api (see apps/api/src/app.ts). Parsed leniently per section so one
// unexpected field does not hide the rest; a section that does not parse is shown as "unexpected shape".
import { z } from "zod";

const probe = z.object({ name: z.string(), host: z.string(), ok: z.boolean(), latencyMs: z.number(), blockNumber: z.string().optional(), error: z.string().optional() });
const btcSource = z.object({ ok: z.boolean(), latencyMs: z.number().optional(), height: z.number().optional(), hash: z.string().optional(), error: z.string().optional() });
const errorObj = z.object({ error: z.string(), detail: z.string().optional() });
const service = z.object({ service: z.string(), updatedAt: z.string(), ageSec: z.number(), status: z.unknown() });
const balance = z.object({ service: z.string(), address: z.string(), balanceWei: z.string().optional(), error: z.string().optional() });
const bridge = z.object({
  reserveHealthy: z.boolean(),
  anyOverdue: z.boolean(),
  overdueCount: z.number().nullable(),
  paused: z.boolean(),
  mintHeadroomSats: z.string(),
});

export const statusSchema = z.object({
  ok: z.boolean(),
  chainId: z.number(),
  contracts: z.enum(["deployed", "not-deployed"]),
  rpc: z.union([z.array(probe), errorObj]),
  bitcoin: z.object({ core: btcSource, second: btcSource, agree: z.boolean().nullable() }),
  db: z.object({ ok: z.boolean(), latencyMs: z.number().optional(), error: z.string().optional() }),
  services: z.union([z.array(service), errorObj]),
  balances: z.array(balance),
  bridge: z.union([bridge, errorObj, z.null()]),
  at: z.string(),
});
export type StatusBody = z.output<typeof statusSchema>;
export type BridgeHealth = z.output<typeof bridge>;

/** A heartbeat older than this is shown as stale (services write one about every 30 s). */
export const HEARTBEAT_STALE_SEC = 120;

export type Tone = "rise" | "lamp" | "ember" | "neutral";

/** Overall verdict for the bridge section: red when minting has stopped for a safety reason. */
export function bridgeTone(b: BridgeHealth | null | { error: string }): Tone {
  if (!b) return "neutral";
  if ("error" in b) return "lamp";
  if (b.anyOverdue || !b.reserveHealthy) return "ember";
  if (b.paused) return "lamp";
  return "rise";
}
