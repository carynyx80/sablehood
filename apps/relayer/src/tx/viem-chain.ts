// viem implementation of TxChain for a local private-key account (key from env only).
import { createWalletClient, decodeErrorResult, fallback, http, BaseError, ContractFunctionRevertedError, type Abi, type Hash, type Hex, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { chainFor } from "@sablehood/indexer/kit";
import type { TxChain, TxRequest, Simulation } from "./sender";

/** Human-readable revert: decoded custom error name when `errorsAbi` knows it, else the selector. */
export function revertReason(e: unknown, errorsAbi?: Abi): string {
  if (e instanceof BaseError) {
    const rev = e.walk((x) => x instanceof ContractFunctionRevertedError) as ContractFunctionRevertedError | null;
    if (rev?.data?.errorName) return `${rev.data.errorName}(${(rev.data.args ?? []).map(String).join(",")})`;
    const raw = e.walk((x) => typeof (x as { data?: unknown }).data === "string") as { data?: string } | null;
    if (raw?.data && raw.data.length >= 10) {
      if (errorsAbi) {
        try {
          const d = decodeErrorResult({ abi: errorsAbi, data: raw.data as Hex });
          return `${d.errorName}(${(d.args ?? []).map(String).join(",")})`;
        } catch {
          /* unknown selector */
        }
      }
      return `revert ${raw.data.slice(0, 10)}`;
    }
    return e.shortMessage;
  }
  return e instanceof Error ? e.message.split("\n")[0]! : String(e);
}

export function viemTxChain(opts: { chainId: number; rpcUrls: string[]; privateKey: `0x${string}`; client: PublicClient; errorsAbi?: Abi }): TxChain {
  const account = privateKeyToAccount(opts.privateKey);
  const chain = chainFor(opts.chainId, opts.rpcUrls);
  const transport = opts.rpcUrls.length === 1 ? http(opts.rpcUrls[0]) : fallback(opts.rpcUrls.map((u) => http(u)));
  const wallet = createWalletClient({ account, chain, transport });
  const pub = opts.client;
  return {
    address: account.address,
    pendingNonce: () => pub.getTransactionCount({ address: account.address, blockTag: "pending" }),
    balance: () => pub.getBalance({ address: account.address }),
    fees: async () => {
      const f = await pub.estimateFeesPerGas();
      return { maxFeePerGas: f.maxFeePerGas!, maxPriorityFeePerGas: f.maxPriorityFeePerGas! };
    },
    simulate: async (req: TxRequest): Promise<Simulation> => {
      try {
        await pub.call({ account: account.address, to: req.to, data: req.data, value: req.value });
        const gas = await pub.estimateGas({ account: account.address, to: req.to, data: req.data, value: req.value });
        return { ok: true, gas };
      } catch (e) {
        return { ok: false, reason: revertReason(e, opts.errorsAbi) };
      }
    },
    send: (req) =>
      wallet.sendTransaction({
        account,
        chain,
        to: req.to,
        data: req.data,
        value: req.value ?? 0n,
        nonce: req.nonce,
        gas: req.gas,
        maxFeePerGas: req.maxFeePerGas,
        maxPriorityFeePerGas: req.maxPriorityFeePerGas,
      }) as Promise<Hash>,
    receipt: async (hash) => {
      try {
        const r = await pub.getTransactionReceipt({ hash });
        return { status: r.status, blockNumber: r.blockNumber };
      } catch {
        return null;
      }
    },
  };
}
