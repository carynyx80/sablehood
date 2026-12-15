import type { Address, Hex } from "viem";
import { SableVaultAbi } from "@sablehood/abi";
import { cancelDigest, rotateDigest, withdrawDigest } from "@sablehood/wots";
import type { DualReadResult } from "@/lib/dualRead";
import type { VaultReadClient } from "./state";

// Every digest a one-time key signs is computed twice: locally with @sablehood/wots (Q6 encoding) and by the
// vault's own view function, read through both RPCs. Signing goes ahead only when all of them are byte-equal.

export type DigestRequest =
  | { kind: "withdraw"; chainId: number; vault: Address; account: Address; root: Hex; token: Address; to: Address; amount: bigint; leaf: number }
  | { kind: "rotate"; chainId: number; vault: Address; account: Address; oldRoot: Hex; newRoot: Hex }
  | { kind: "cancel"; chainId: number; vault: Address; account: Address; root: Hex; nonce: bigint };

export function localDigest(r: DigestRequest): Hex {
  switch (r.kind) {
    case "withdraw":
      return withdrawDigest({ chainId: r.chainId, vault: r.vault, account: r.account, root: r.root, token: r.token, to: r.to, amount: r.amount, leaf: r.leaf });
    case "rotate":
      return rotateDigest({ chainId: r.chainId, vault: r.vault, account: r.account, oldRoot: r.oldRoot, newRoot: r.newRoot });
    case "cancel":
      return cancelDigest({ chainId: r.chainId, vault: r.vault, account: r.account, root: r.root, exitNonce: r.nonce });
  }
}

/** The vault's digest view for the same request. withdraw and cancel use the account's current root on chain. */
export function chainDigest(client: VaultReadClient, r: DigestRequest, blockNumber: bigint): Promise<Hex> {
  const at = { address: r.vault, abi: SableVaultAbi, blockNumber } as const;
  switch (r.kind) {
    case "withdraw":
      return client.readContract({ ...at, functionName: "withdrawDigest", args: [r.account, r.token, r.to, r.amount, r.leaf] });
    case "rotate":
      return client.readContract({ ...at, functionName: "rotateDigest", args: [r.account, r.oldRoot, r.newRoot] });
    case "cancel":
      return client.readContract({ ...at, functionName: "cancelDigest", args: [r.account, r.nonce] });
  }
}

export type DigestProblem = "reads" | "mismatch";
export class DigestCheckError extends Error {
  readonly problem: DigestProblem;
  constructor(problem: DigestProblem, message: string) {
    super(message);
    this.name = "DigestCheckError";
    this.problem = problem;
  }
}

/**
 * The digest to sign: returned only when both RPCs agree on the vault's view and it equals the local
 * computation byte for byte. Otherwise throws DigestCheckError (signing must not go ahead).
 */
export function agreedDigest(local: Hex, chain: DualReadResult<Hex>): Hex {
  if (chain.status !== "agree") throw new DigestCheckError("reads", `digest reads: ${chain.status}`);
  if (chain.value.toLowerCase() !== local.toLowerCase())
    throw new DigestCheckError("mismatch", `vault digest ${chain.value} differs from local ${local}`);
  return local.toLowerCase() as Hex;
}
