import * as z from "zod/v4-mini";
import { CHAINS, brand, copy } from "@/config";

// Public env (section 16). Every NEXT_PUBLIC_* name is referenced literally so Next.js can inline it.
const raw = {
  NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
  NEXT_PUBLIC_STAGE: process.env.NEXT_PUBLIC_STAGE,
  NEXT_PUBLIC_CHAIN_ID: process.env.NEXT_PUBLIC_CHAIN_ID,
  NEXT_PUBLIC_RPC_PRIMARY: process.env.NEXT_PUBLIC_RPC_PRIMARY,
  NEXT_PUBLIC_RPC_SECONDARY: process.env.NEXT_PUBLIC_RPC_SECONDARY,
  NEXT_PUBLIC_ETH_MAINNET_RPC: process.env.NEXT_PUBLIC_ETH_MAINNET_RPC,
  NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL,
  NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID: process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID,
  NEXT_PUBLIC_BTC_NETWORK: process.env.NEXT_PUBLIC_BTC_NETWORK,
  NEXT_PUBLIC_BTC_EXPLORERS: process.env.NEXT_PUBLIC_BTC_EXPLORERS,
  NEXT_PUBLIC_TOKEN_ADDRESS: process.env.NEXT_PUBLIC_TOKEN_ADDRESS,
};

const blank = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);
const opt = <T extends z.ZodMiniType>(schema: T) => z.pipe(z.transform(blank), z.optional(schema));
const url = (what: string) => z.url({ error: `${what} must be an absolute URL` });
const chainIds = Object.keys(CHAINS);

// zod/v4-mini keeps the validator small enough to ship to the browser with every page.
export const envSchema = z.object({
  NEXT_PUBLIC_SITE_URL: opt(url("NEXT_PUBLIC_SITE_URL")),
  NEXT_PUBLIC_STAGE: z.pipe(
    z.transform(blank),
    z._default(z.enum(["1", "2", "3"], { error: "NEXT_PUBLIC_STAGE must be 1, 2 or 3" }), "1"),
  ),
  NEXT_PUBLIC_CHAIN_ID: z.pipe(
    z.transform(blank),
    z._default(
      z.string().check(z.refine((v) => chainIds.includes(v), { error: `NEXT_PUBLIC_CHAIN_ID must be one of ${chainIds.join(", ")}` })),
      String(brand.chain.id),
    ),
  ),
  NEXT_PUBLIC_RPC_PRIMARY: opt(url("NEXT_PUBLIC_RPC_PRIMARY")),
  NEXT_PUBLIC_RPC_SECONDARY: opt(url("NEXT_PUBLIC_RPC_SECONDARY")),
  NEXT_PUBLIC_ETH_MAINNET_RPC: opt(url("NEXT_PUBLIC_ETH_MAINNET_RPC")),
  NEXT_PUBLIC_API_URL: opt(url("NEXT_PUBLIC_API_URL")),
  NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID: opt(
    z.string().check(z.minLength(8, { error: "NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID looks too short" })),
  ),
  NEXT_PUBLIC_BTC_NETWORK: z.pipe(
    z.transform(blank),
    z._default(
      z.enum(["mainnet", "testnet", "signet", "regtest"], { error: "NEXT_PUBLIC_BTC_NETWORK must be mainnet, testnet, signet or regtest" }),
      "mainnet",
    ),
  ),
  NEXT_PUBLIC_BTC_EXPLORERS: z.pipe(
    z.transform((v: unknown) =>
      typeof v === "string" && v.trim() ? v.split(",").map((x) => x.trim()).filter(Boolean) : [],
    ),
    z.array(url("each NEXT_PUBLIC_BTC_EXPLORERS entry")),
  ),
  NEXT_PUBLIC_TOKEN_ADDRESS: opt(
    z.string().check(z.regex(/^0x[0-9a-fA-F]{40}$/, { error: "NEXT_PUBLIC_TOKEN_ADDRESS must be a 0x-prefixed 20-byte address" })),
  ),
});

type Parsed = z.output<typeof envSchema>;
export type Env = Omit<Parsed, "NEXT_PUBLIC_STAGE" | "NEXT_PUBLIC_CHAIN_ID"> & {
  NEXT_PUBLIC_STAGE: 1 | 2 | 3;
  NEXT_PUBLIC_CHAIN_ID: number;
};

export function parseEnv(input: Record<string, string | undefined>): Env {
  const r = envSchema.safeParse(input);
  if (!r.success) {
    const lines = r.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid web environment variables:\n${lines}\nSee apps/web/.env.example.`);
  }
  return {
    ...r.data,
    NEXT_PUBLIC_STAGE: Number(r.data.NEXT_PUBLIC_STAGE) as 1 | 2 | 3,
    NEXT_PUBLIC_CHAIN_ID: Number(r.data.NEXT_PUBLIC_CHAIN_ID),
  };
}

export const env: Env = parseEnv(raw);

/** The RPC endpoints the browser uses, and where each came from. */
export interface RpcEndpoint {
  url: string;
  origin: "env" | "config";
  label: string;
}

export function rpcEndpoints(e: Env = env): RpcEndpoint[] {
  const chain = CHAINS[e.NEXT_PUBLIC_CHAIN_ID];
  const list: RpcEndpoint[] = [];
  if (e.NEXT_PUBLIC_RPC_PRIMARY) list.push({ url: e.NEXT_PUBLIC_RPC_PRIMARY, origin: "env", label: copy.status.sourceLabels.primary });
  else if (chain) list.push({ url: chain.publicRpc.value, origin: "config", label: copy.status.sourceLabels.publicPrimary });
  if (e.NEXT_PUBLIC_RPC_SECONDARY) list.push({ url: e.NEXT_PUBLIC_RPC_SECONDARY, origin: "env", label: copy.status.sourceLabels.secondary });
  return list;
}

export function siteUrl(e: Env = env): string {
  return (e.NEXT_PUBLIC_SITE_URL ?? brand.domain) || "http://localhost:3000";
}
