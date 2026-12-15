import type { Address, Hex, PublicClient } from "viem";
import { SableVaultAbi } from "@sablehood/abi";
import type { ExitInfo, ExitStateCode } from "./exit";

/** The subset of a viem public client the vault reads use (a plain object in unit tests). */
export type VaultReadClient = Pick<PublicClient, "readContract" | "getBlock">;

export const ZERO_ROOT: Hex = `0x${"0".repeat(64)}`;
export const NATIVE: Address = "0x0000000000000000000000000000000000000000";

export interface VaultBalance {
  token: Address;
  amount: bigint;
}

/** Everything security-relevant about one account, read at one block. Compared across both RPCs. */
export interface VaultSnapshot {
  account: Address;
  root: Hex;
  closed: boolean;
  exitState: ExitStateCode;
  exit: ExitInfo;
  exitNonce: bigint;
  /** usedBitmap(root, 0..3); all zero when there is no root. */
  bitmap: [bigint, bigint, bigint, bigint];
  usedCount: bigint;
  balances: VaultBalance[];
  verifier: Address;
  blockTimestamp: bigint;
}

export async function readVaultSnapshot(
  client: VaultReadClient,
  vault: Address,
  account: Address,
  blockNumber: bigint,
): Promise<VaultSnapshot> {
  const at = { address: vault, abi: SableVaultAbi, blockNumber } as const;
  const [root, closed, exitRes, exitNonce, tokens, verifier, block] = await Promise.all([
    client.readContract({ ...at, functionName: "rootOf", args: [account] }),
    client.readContract({ ...at, functionName: "closed", args: [account] }),
    client.readContract({ ...at, functionName: "exitState", args: [account] }),
    client.readContract({ ...at, functionName: "exitNonce", args: [account] }),
    client.readContract({ ...at, functionName: "tokensOf", args: [account] }),
    client.readContract({ ...at, functionName: "verifier" }),
    client.getBlock({ blockNumber }),
  ]);
  const hasRoot = root.toLowerCase() !== ZERO_ROOT;
  const words = hasRoot
    ? await Promise.all([0n, 1n, 2n, 3n].map((w) => client.readContract({ ...at, functionName: "usedBitmap", args: [root, w] })))
    : [0n, 0n, 0n, 0n];
  const usedCount = hasRoot ? await client.readContract({ ...at, functionName: "usedCount", args: [root] }) : 0n;
  const amounts = await Promise.all(
    tokens.map((t) => client.readContract({ ...at, functionName: "balanceOf", args: [account, t] })),
  );
  const [state, e] = exitRes;
  return {
    account,
    root,
    closed,
    exitState: Number(state) as ExitStateCode,
    exit: { to: e.to, nonce: BigInt(e.nonce), unlockAt: BigInt(e.unlockAt), expiresAt: BigInt(e.expiresAt) },
    exitNonce: BigInt(exitNonce),
    bitmap: [words[0]!, words[1]!, words[2]!, words[3]!],
    usedCount,
    balances: tokens.map((token, i) => ({ token, amount: amounts[i]! })),
    verifier,
    blockTimestamp: block.timestamp,
  };
}

export const hasRoot = (s: Pick<VaultSnapshot, "root">) => s.root.toLowerCase() !== ZERO_ROOT;

/** Used leaves from the snapshot's bitmap, and the highest one (null when none is used). */
export function usedLeaves(s: Pick<VaultSnapshot, "bitmap">): { used: Set<number>; highest: number | null } {
  const used = new Set<number>();
  s.bitmap.forEach((w, wi) => {
    for (let i = 0; i < 256; i++) if ((w >> BigInt(i)) & 1n) used.add(wi * 256 + i);
  });
  let highest: number | null = null;
  for (const l of used) if (highest === null || l > highest) highest = l;
  return { used, highest };
}

/** Balances with something left in them (a closed account may still hold tokens whose exit transfer failed). */
export const nonZeroBalances = (s: Pick<VaultSnapshot, "balances">) => s.balances.filter((b) => b.amount > 0n);
