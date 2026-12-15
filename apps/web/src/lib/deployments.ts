import { z } from "zod";
import { RAW_DEPLOYMENTS, RAW_STAGE3 } from "@/generated/deployments";
import { env } from "./env";

// deployments/<chainId>.json is written by the contracts deploy script (Appendix Q7.6) and bundled at build.
// Accepted shapes: { contracts: { Name: { address, ... } } } or { addresses: { Name: "0x..." } }.
const addr = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const contractEntry = z
  .object({
    address: addr,
    txHash: z.string().optional(),
    deployTx: z.string().optional(),
    block: z.union([z.number(), z.string()]).optional(),
    codeHash: z.string().optional(),
  })
  .passthrough();

const fileSchema = z
  .object({
    chainId: z.union([z.number(), z.string()]).optional(),
    contracts: z.record(z.union([contractEntry, addr])).optional(),
    addresses: z.record(addr).optional(),
    gitCommit: z.string().optional(),
    commit: z.string().optional(),
    compiler: z.unknown().optional(),
  })
  .passthrough();

export interface DeployedContract {
  name: string;
  address: `0x${string}`;
  txHash?: string;
  block?: string;
  codeHash?: string;
}

/** A call the deploy recorded for a SableGovernor proposal (stage 3: market listings, calendars). */
export interface GovernorCall {
  target: `0x${string}`;
  data: `0x${string}`;
}

/** Perps facts from the stage-3 record: the collateral token and the governor calls still to be proposed. */
export interface PerpsRecord {
  /** Collateral token the perps and pool were deployed with (`params.sats`), when recorded. */
  collateral?: `0x${string}`;
  governorCalls: GovernorCall[];
  /** True when the deploy listed the markets itself (no governor calls left to make). */
  marketsListed: boolean;
}

export interface Deployment {
  chainId: number;
  commit?: string;
  contracts: Record<string, DeployedContract>;
  /** Present when a stage-3 record (or the merged file's perps section) is bundled. */
  perps?: PerpsRecord;
}

export function normalizeDeployment(chainId: number, raw: unknown): Deployment | null {
  const r = fileSchema.safeParse(raw);
  if (!r.success) return null;
  const out: Record<string, DeployedContract> = {};
  for (const [name, v] of Object.entries(r.data.addresses ?? {})) out[name] = { name, address: v as `0x${string}` };
  for (const [name, v] of Object.entries(r.data.contracts ?? {})) {
    if (typeof v === "string") out[name] = { name, address: v as `0x${string}` };
    else
      out[name] = {
        name,
        address: v.address as `0x${string}`,
        txHash: v.txHash ?? v.deployTx,
        block: v.block === undefined ? undefined : String(v.block),
        codeHash: v.codeHash,
      };
  }
  if (Object.keys(out).length === 0) return null;
  return { chainId, commit: r.data.gitCommit ?? r.data.commit, contracts: out };
}

const hex = z.string().regex(/^0x([0-9a-fA-F]{2})*$/);
const callSchema = z.object({ target: addr, data: hex.min(10) });
/** Foundry writes each call either as an object or as a JSON string of one. */
const callEntry = z.union([
  callSchema,
  z.string().transform((v, ctx) => {
    try {
      return callSchema.parse(JSON.parse(v));
    } catch {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "not a governor call" });
      return z.NEVER;
    }
  }),
]);
const stage3Schema = z
  .object({
    chainId: z.union([z.number(), z.string()]).optional(),
    scriptBlock: z.union([z.number(), z.string()]).optional(),
    contracts: z.record(z.union([contractEntry, addr])).optional(),
    params: z.object({ sats: addr.optional() }).passthrough().optional(),
    marketsListed: z.boolean().optional(),
    governorCalls: z.array(callEntry).optional(),
  })
  .passthrough();
const mergedPerpsSchema = z
  .object({
    perps: z.object({ sats: addr.optional(), collateral: addr.optional(), marketsListed: z.boolean().optional() }).passthrough().optional(),
    governorCalls: z.array(callEntry).optional(),
  })
  .passthrough();

/**
 * Folds the stage-3 record into the merged deployment: its contracts are added where the merged file does not
 * have them yet (their block is the record's script block, a lower bound for event scans), and the collateral
 * token and governor calls are taken from whichever of the two records carries them.
 */
export function withStage3(chainId: number, base: Deployment | null, rawMerged: unknown, rawStage3: unknown): Deployment | null {
  const s3 = rawStage3 === undefined ? null : stage3Schema.safeParse(rawStage3);
  const merged = mergedPerpsSchema.safeParse(rawMerged ?? {});
  const stage = s3?.success && (s3.data.chainId === undefined || Number(s3.data.chainId) === chainId) ? s3.data : null;
  let out = base;
  if (stage) {
    const extra = normalizeDeployment(chainId, { contracts: stage.contracts ?? {} });
    if (extra) {
      const contracts = { ...(out?.contracts ?? {}) };
      const block = stage.scriptBlock === undefined ? undefined : String(stage.scriptBlock);
      for (const [name, c] of Object.entries(extra.contracts)) {
        if (!contracts[name]) contracts[name] = { ...c, block: c.block ?? block };
      }
      out = { chainId, ...(out ?? {}), contracts };
    }
  }
  if (!out) return null;
  const m = merged.success ? merged.data : null;
  const collateral = (stage?.params?.sats ?? m?.perps?.collateral ?? m?.perps?.sats) as `0x${string}` | undefined;
  const calls = (m?.governorCalls ?? stage?.governorCalls) as GovernorCall[] | undefined;
  if (stage || m?.perps || m?.governorCalls) {
    out = {
      ...out,
      perps: {
        ...(collateral ? { collateral } : {}),
        governorCalls: calls ?? [],
        marketsListed: Boolean(m?.perps?.marketsListed ?? stage?.marketsListed),
      },
    };
  }
  return out;
}

export function getDeployment(chainId: number = env.NEXT_PUBLIC_CHAIN_ID): Deployment | null {
  const raw = RAW_DEPLOYMENTS[String(chainId)];
  const base = raw === undefined ? null : normalizeDeployment(chainId, raw);
  return withStage3(chainId, base, raw, RAW_STAGE3[String(chainId)]);
}

/** Address of a named contract on the active chain, or null when it is not deployed there. */
export function contractAddress(name: string, chainId?: number): `0x${string}` | null {
  return getDeployment(chainId)?.contracts[name]?.address ?? null;
}

/** Contracts expected per stage (sections 1.2, 3). Used by /contracts and the not-deployed states. */
export const EXPECTED_CONTRACTS: { stage: 1 | 2 | 3; names: string[] }[] = [
  { stage: 1, names: ["WotsVerifier", "EcdsaVerifier", "SableVerifierRouter", "SableVault", "SableKeys"] },
  { stage: 2, names: ["BtcHeaderRelay", "SableSats", "DepositRegistry", "SableBridge", "ReserveLedger", "SableGovernor"] },
  { stage: 3, names: ["SableOracle", "SableRiskConfig", "SablePool", "SablePerps", "FeeCollector"] },
];
