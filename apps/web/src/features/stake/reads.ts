// SableStaking (and SableBuyback, when deployed) snapshots, read at one block for the dual-read helper.
import { SableBuybackAbi, SableStakingAbi, SableTokenAbi } from "@sablehood/abi";
import type { PublicClient } from "viem";

type Client = Pick<PublicClient, "readContract" | "getLogs" | "getBlock">;
type Address = `0x${string}`;

export interface StakeAddresses {
  staking: Address;
  buyback: Address | null;
  token: Address;
  fromBlock: bigint;
}

export interface Distribution {
  amount: bigint;
  blockNumber: bigint;
  tx: `0x${string}`;
}

export interface StakeSnapshot {
  blockTimestamp: bigint;
  stakeToken: Address;
  rewardToken: Address;
  tokenDecimals: number;
  tokenSymbol: string;
  totalStaked: bigint;
  cooldownSec: bigint;
  distributions: Distribution[];
  buybacks: { satsIn: bigint; burned: bigint; blockNumber: bigint; tx: `0x${string}` }[] | null;
}

export interface StakeAccount {
  balance: bigint;
  allowance: bigint;
  staked: bigint;
  earned: bigint;
  pending: { amount: bigint; unlockAt: bigint };
}

const rewardAdded = SableStakingAbi.find((x) => x.type === "event" && x.name === "RewardAdded")!;
const buybackExecuted = SableBuybackAbi.find((x) => x.type === "event" && x.name === "BuybackExecuted")!;
/** Most recent events listed. */
export const EVENT_HISTORY = 20;

export async function readStake(c: Client, a: StakeAddresses, blockNumber: bigint): Promise<StakeSnapshot> {
  const st = { address: a.staking, abi: SableStakingAbi } as const;
  const range = { fromBlock: a.fromBlock, toBlock: blockNumber } as const;
  const [block, stakeToken, rewardToken, totalStaked, cooldownSec, decimals, symbol, rewards, buys] = await Promise.all([
    c.getBlock({ blockNumber }),
    c.readContract({ ...st, functionName: "stakeToken", blockNumber }),
    c.readContract({ ...st, functionName: "rewardToken", blockNumber }),
    c.readContract({ ...st, functionName: "totalStaked", blockNumber }),
    c.readContract({ ...st, functionName: "UNSTAKE_COOLDOWN", blockNumber }),
    c.readContract({ address: a.token, abi: SableTokenAbi, functionName: "decimals", blockNumber }),
    c.readContract({ address: a.token, abi: SableTokenAbi, functionName: "symbol", blockNumber }),
    c.getLogs({ ...range, address: a.staking, event: rewardAdded } as never) as unknown as Promise<
      { args: { amount: bigint }; blockNumber: bigint; transactionHash: `0x${string}` }[]
    >,
    a.buyback
      ? (c.getLogs({ ...range, address: a.buyback, event: buybackExecuted } as never) as unknown as Promise<
          { args: { satsIn: bigint; sableBurned: bigint }; blockNumber: bigint; transactionHash: `0x${string}` }[]
        >)
      : Promise.resolve(null),
  ]);
  return {
    blockTimestamp: block.timestamp,
    stakeToken: stakeToken as Address,
    rewardToken: rewardToken as Address,
    tokenDecimals: Number(decimals),
    tokenSymbol: symbol,
    totalStaked,
    cooldownSec: BigInt(cooldownSec),
    distributions: rewards
      .slice(-EVENT_HISTORY)
      .reverse()
      .map((l) => ({ amount: l.args.amount, blockNumber: l.blockNumber, tx: l.transactionHash })),
    buybacks: buys
      ? buys
          .slice(-EVENT_HISTORY)
          .reverse()
          .map((l) => ({ satsIn: l.args.satsIn, burned: l.args.sableBurned, blockNumber: l.blockNumber, tx: l.transactionHash }))
      : null,
  };
}

export async function readStakeAccount(c: Client, a: StakeAddresses, account: Address, blockNumber: bigint): Promise<StakeAccount> {
  const st = { address: a.staking, abi: SableStakingAbi } as const;
  const tk = { address: a.token, abi: SableTokenAbi } as const;
  const [balance, allowance, staked, earned, pending] = await Promise.all([
    c.readContract({ ...tk, functionName: "balanceOf", args: [account], blockNumber }),
    c.readContract({ ...tk, functionName: "allowance", args: [account, a.staking], blockNumber }),
    c.readContract({ ...st, functionName: "stakedOf", args: [account], blockNumber }),
    c.readContract({ ...st, functionName: "earned", args: [account], blockNumber }),
    c.readContract({ ...st, functionName: "pendingUnstake", args: [account], blockNumber }),
  ]);
  return { balance, allowance, staked, earned, pending: { amount: pending[0], unlockAt: BigInt(pending[1]) } };
}
