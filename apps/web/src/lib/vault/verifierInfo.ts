import { keccak256, type Address, type Hex, type PublicClient } from "viem";
import { SableVaultAbi, SableVerifierRouterAbi } from "@sablehood/abi";

export type InfoClient = Pick<PublicClient, "readContract" | "getCode">;

export interface VerifierInfo {
  vaultVerifier: Address | null;
  routerEcdsa: Address | null;
  routerWots: Address | null;
  routerAdmin: Address | null;
  routerPendingAdmin: Address | null;
  /** keccak256 of the runtime code at each address; null when there is no code. */
  codeHashes: Record<string, Hex | null>;
}

/** Vault and router state shown side by side on /proof, plus code hashes, read at one block. */
export async function readVerifierInfo(
  client: InfoClient,
  addrs: { vault?: Address; router?: Address; contracts: Record<string, Address> },
  blockNumber: bigint,
): Promise<VerifierInfo> {
  const r = addrs.router;
  const [vaultVerifier, routerEcdsa, routerWots, routerAdmin, routerPendingAdmin] = await Promise.all([
    addrs.vault ? client.readContract({ address: addrs.vault, abi: SableVaultAbi, functionName: "verifier", blockNumber }) : null,
    r ? client.readContract({ address: r, abi: SableVerifierRouterAbi, functionName: "verifiers", args: [1], blockNumber }) : null,
    r ? client.readContract({ address: r, abi: SableVerifierRouterAbi, functionName: "verifiers", args: [2], blockNumber }) : null,
    r ? client.readContract({ address: r, abi: SableVerifierRouterAbi, functionName: "admin", blockNumber }) : null,
    r ? client.readContract({ address: r, abi: SableVerifierRouterAbi, functionName: "pendingAdmin", blockNumber }) : null,
  ]);
  const names = Object.keys(addrs.contracts).sort();
  const codes = await Promise.all(names.map((n) => client.getCode({ address: addrs.contracts[n]!, blockNumber })));
  const codeHashes: Record<string, Hex | null> = {};
  names.forEach((n, i) => {
    const code = codes[i];
    codeHashes[n] = code && code !== "0x" ? keccak256(code) : null;
  });
  return { vaultVerifier, routerEcdsa, routerWots, routerAdmin, routerPendingAdmin, codeHashes };
}

export const sameAddress = (a: Address | null, b: Address | null) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
