// `custody fetch`: the only online step. Read-only RPC calls produce pending.json (Pending withdrawals and
// declared reserve scripts) that the offline machine uses. No transaction is ever sent.
import { createPublicClient, http, keccak256, type Address, type PublicClient } from "viem";
import { DepositRegistryAbi, ReserveLedgerAbi, SableBridgeAbi } from "@sablehood/abi";
import type { PendingFile } from "./types";

const WITHDRAWAL_PENDING = 1;

export async function fetchPending(o: {
  rpcUrl?: string;
  client?: PublicClient;
  bridge: Address;
  ledger: Address;
  registry: Address;
  fromBlock: bigint;
}): Promise<PendingFile> {
  const client = o.client ?? createPublicClient({ transport: http(o.rpcUrl) });
  const blockNumber = await client.getBlockNumber();
  const at = { blockNumber };
  const chainId = await client.getChainId();
  const [cursor, count] = await Promise.all([
    client.readContract({ address: o.bridge, abi: SableBridgeAbi, functionName: "withdrawalCursor", ...at }),
    client.readContract({ address: o.bridge, abi: SableBridgeAbi, functionName: "withdrawalCount", ...at }),
  ]);
  const withdrawals: PendingFile["withdrawals"] = [];
  for (let id = cursor > 0n ? cursor : 1n; id <= count; id++) {
    const w = await client.readContract({ address: o.bridge, abi: SableBridgeAbi, functionName: "getWithdrawal", args: [id], ...at });
    if (Number(w.state) !== WITHDRAWAL_PENDING) continue;
    if (keccak256(w.script) !== w.scriptKeccak) throw new Error(`withdrawal ${id}: script does not match its keccak`);
    withdrawals.push({ id: Number(id), script: w.script.slice(2).toLowerCase(), sats: BigInt(w.sats), maxFeeSats: BigInt(w.maxFeeSats) });
  }
  const [declared, registered] = await Promise.all([
    client.getContractEvents({ address: o.ledger, abi: ReserveLedgerAbi, eventName: "ReserveScriptAdded", fromBlock: o.fromBlock, toBlock: blockNumber }),
    client.getContractEvents({ address: o.registry, abi: DepositRegistryAbi, eventName: "ScriptRegistered", fromBlock: o.fromBlock, toBlock: blockNumber }),
  ]);
  const reserveScripts = [
    ...new Set([
      ...declared.map((e) => String(e.args.script).slice(2).toLowerCase()),
      ...registered.map((e) => `0020${String(e.args.scriptHash).slice(2).toLowerCase()}`),
    ]),
  ];
  return { chainId, bridge: o.bridge, blockNumber: blockNumber.toString(), withdrawals, reserveScripts };
}
