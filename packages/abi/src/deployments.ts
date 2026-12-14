// deployments/<chainId>.json (Appendix Q7.6): addresses, deploy tx, block, compiler settings, git commit.
// Parsing only (browser-safe). File loading lives in ./node.ts.
import { z } from "zod";

const hex = (bytes?: number) =>
  z.string().regex(bytes ? new RegExp(`^0x[0-9a-fA-F]{${bytes * 2}}$`) : /^0x[0-9a-fA-F]*$/);

export const ContractDeploymentSchema = z.object({
  address: hex(20).transform((s) => s as `0x${string}`),
  deployTx: hex(32).transform((s) => s as `0x${string}`),
  block: z.number().int().nonnegative(),
});

export const DeploymentsSchema = z.object({
  chainId: z.number().int().positive(),
  commit: z.string().min(7),
  compiler: z
    .object({
      version: z.string(),
      optimizer: z.boolean(),
      runs: z.number().int().nonnegative(),
      viaIR: z.boolean(),
      evmVersion: z.string(),
    })
    .passthrough(),
  contracts: z.record(z.string(), ContractDeploymentSchema),
});

export type ContractDeployment = z.infer<typeof ContractDeploymentSchema>;
export type Deployments = z.infer<typeof DeploymentsSchema>;

/** Contract names used as keys in `contracts` (deploy scripts must use these exact names). */
export const CONTRACT_NAMES = [
  "WotsVerifier",
  "EcdsaVerifier",
  "SableVerifierRouter",
  "SableVault",
  "SableKeys",
  "BtcHeaderRelay",
  "DepositRegistry",
  "SableSats",
  "ReserveLedger",
  "SableBridge",
  "SableRiskConfig",
  "SableOracle",
  "SablePool",
  "SablePerps",
  "FeeCollector",
  "SableGovernor",
  "SableMultisig",
] as const;
export type ContractName = (typeof CONTRACT_NAMES)[number];

export class DeploymentsError extends Error {
  override name = "DeploymentsError";
}

/** Validate a parsed deployments object. Throws DeploymentsError with the zod issues on a bad shape. */
export function parseDeployments(value: unknown, expectedChainId?: number): Deployments {
  const r = DeploymentsSchema.safeParse(value);
  if (!r.success) {
    const issues = r.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ");
    throw new DeploymentsError(`invalid deployments file: ${issues}`);
  }
  if (expectedChainId !== undefined && r.data.chainId !== expectedChainId) {
    throw new DeploymentsError(`deployments file is for chain ${r.data.chainId}, expected ${expectedChainId}`);
  }
  return r.data;
}

/** Address of a deployed contract, or null when the contract is not in the file. */
export function addressOf(d: Deployments | null, name: ContractName | string): `0x${string}` | null {
  return d?.contracts[name]?.address ?? null;
}

/** Lowest deploy block among the listed contracts (a sane default indexer start), or null. */
export function firstDeployBlock(d: Deployments | null): number | null {
  if (!d) return null;
  const blocks = Object.values(d.contracts).map((c) => c.block);
  return blocks.length ? Math.min(...blocks) : null;
}
