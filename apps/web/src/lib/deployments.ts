import { z } from "zod";
import { RAW_DEPLOYMENTS } from "@/generated/deployments";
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

export interface Deployment {
  chainId: number;
  commit?: string;
  contracts: Record<string, DeployedContract>;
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

export function getDeployment(chainId: number = env.NEXT_PUBLIC_CHAIN_ID): Deployment | null {
  const raw = RAW_DEPLOYMENTS[String(chainId)];
  return raw === undefined ? null : normalizeDeployment(chainId, raw);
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
