// Margin-account one-time keys (section 4.2): rebuild the tree bound to the perps contract, pick an unused
// leaf, and check the withdraw digest from SablePerpsViews against the one computed locally.
import { SablePerpsAbi, SablePerpsViewsAbi } from "@sablehood/abi";
import { marginWithdrawDigest } from "@sablehood/wots";
import type { PublicClient } from "viem";
import type { Address } from "./addresses";

type Client = Pick<PublicClient, "readContract">;

/** Highest key epoch tried when matching a phrase to the on-chain root (one per rotation). */
export const MAX_EPOCH = 31;

export async function readUsedBitmap(c: Client, perps: Address, root: `0x${string}`, blockNumber: bigint): Promise<bigint[]> {
  return Promise.all(
    [0n, 1n, 2n, 3n].map((w) => c.readContract({ address: perps, abi: SablePerpsAbi, functionName: "usedBitmap", args: [root, w], blockNumber })),
  );
}

export function leafUsed(bitmap: readonly bigint[], leaf: number): boolean {
  const w = bitmap[leaf >> 8] ?? 0n;
  return ((w >> BigInt(leaf & 0xff)) & 1n) === 1n;
}

export interface WithdrawDigestArgs {
  views: Address;
  perps: Address;
  chainId: number;
  account: Address;
  root: `0x${string}`;
  sats: Address;
  to: Address;
  amount: bigint;
  leaf: number;
}

/** Digest as SablePerpsViews returns it (the contract field is the perps address, not the views address). */
export function readWithdrawDigest(c: Client, x: WithdrawDigestArgs, blockNumber: bigint): Promise<`0x${string}`> {
  return c.readContract({
    address: x.views,
    abi: SablePerpsViewsAbi,
    functionName: "marginWithdrawDigest",
    args: [x.account, x.sats, x.to, x.amount, x.leaf],
    blockNumber,
  });
}

/** The same digest computed here from section 4.4 (@sablehood/wots, KAT-locked). */
export function localWithdrawDigest(x: WithdrawDigestArgs): `0x${string}` {
  return marginWithdrawDigest({
    chainId: x.chainId,
    perps: x.perps,
    account: x.account,
    root: x.root,
    token: x.sats,
    to: x.to,
    amount: x.amount,
    leaf: x.leaf,
  });
}
