// Node-side actors for the bridge e2e: the operator (registers scripts), the relayer (headers and proofs),
// the reserves attester, the guardian and the governor. All are anvil's unlocked accounts; they sign via
// eth_sendTransaction, so the tests hold no keys either.
import { readFileSync } from "node:fs";
import { createPublicClient, createWalletClient, defineChain, http, sha256, type Address, type Hex } from "viem";
import { bytesToHex, deriveDepositAddress, hexToBytes, sha256d } from "@sablehood/btc";
import { utxoSetRoot } from "@sablehood/reserves/root";
import { BtcHeaderRelayAbi } from "@sablehood/abi/generated/BtcHeaderRelay";
import { DepositRegistryAbi } from "@sablehood/abi/generated/DepositRegistry";
import { ReserveLedgerAbi } from "@sablehood/abi/generated/ReserveLedger";
import { SableBridgeAbi } from "@sablehood/abi/generated/SableBridge";
import { mineBlocks, rawTx, type MinedTx, type Outpoint } from "./btc";
import { CHAIN_ID, STATE_FILE, type StackState } from "./stack";

export const stack = (): StackState => JSON.parse(readFileSync(STATE_FILE, "utf8"));

export function actors() {
  const s = stack();
  const chain = defineChain({ id: CHAIN_ID, name: "anvil (e2e)", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [s.rpc] } } });
  const pub = createPublicClient({ chain, transport: http(s.rpc) });
  const wallet = createWalletClient({ chain, transport: http(s.rpc) });
  const a = (n: string) => s.contracts[n]!.address as Address;
  const accounts = async () => (await pub.request({ method: "eth_accounts" as never })) as Address[];

  const send = async (from: Address, req: { address: Address; abi: readonly unknown[]; functionName: string; args?: readonly unknown[] }) => {
    const hash = await wallet.writeContract({ ...req, account: from, chain } as never);
    const r = await pub.waitForTransactionReceipt({ hash });
    if (r.status !== "success") throw new Error(`${req.functionName} reverted`);
    return hash;
  };

  let btcTime = 0;
  /** Bitcoin blocks on top of the relay's tip, submitted by the relayer. Returns the mined tx when given. */
  const mine = async (relayer: Address, count: number, outputs?: { script: Uint8Array; value: bigint }[], spend?: Outpoint): Promise<MinedTx | null> => {
    const tip = (await pub.readContract({ address: a("BtcHeaderRelay"), abi: BtcHeaderRelayAbi, functionName: "bestTip" })) as Hex;
    const h = (await pub.readContract({ address: a("BtcHeaderRelay"), abi: BtcHeaderRelayAbi, functionName: "getHeader", args: [tip] })) as { timestamp: number };
    btcTime = Math.max(btcTime, h.timestamp);
    const tx = outputs ? rawTx(outputs, spend) : undefined;
    const b = mineBlocks(hexToBytes(tip.slice(2)), btcTime, count, tx);
    btcTime = b.lastTime;
    await send(relayer, { address: a("BtcHeaderRelay"), abi: BtcHeaderRelayAbi, functionName: "submitHeaders", args: [b.headers] });
    return b.mined;
  };

  const depositAddress = (index: number) => deriveDepositAddress(s.xpubs, index, "regtest");

  const register = async (operator: Address, account: Address) => {
    const info = (await pub.readContract({ address: a("DepositRegistry"), abi: DepositRegistryAbi, functionName: "depositInfo", args: [account] })) as readonly [boolean, number, Hex];
    const d = depositAddress(info[1]);
    await send(operator, { address: a("DepositRegistry"), abi: DepositRegistryAbi, functionName: "registerScript", args: [account, info[1], `0x${d.scriptHash}`] });
    return d;
  };

  /** Attest the given reserve outputs at the block `minConf` deep (docs/reserves-root.md). */
  const attest = async (attester: Address, utxos: { txid: string; vout: number; valueSats: bigint; script: string }[], minConf = 6) => {
    const best = (await pub.readContract({ address: a("BtcHeaderRelay"), abi: BtcHeaderRelayAbi, functionName: "bestHeight" })) as bigint;
    const height = best - BigInt(minConf) + 1n;
    const blockHash = (await pub.readContract({ address: a("BtcHeaderRelay"), abi: BtcHeaderRelayAbi, functionName: "blockHashAt", args: [height] })) as Hex;
    const total = utxos.reduce((x, u) => x + u.valueSats, 0n);
    await send(attester, { address: a("ReserveLedger"), abi: ReserveLedgerAbi, functionName: "attest", args: [height, blockHash, total, utxoSetRoot(utxos)] });
    return { height, blockHash, total, root: utxoSetRoot(utxos) };
  };

  const proveDeposit = (relayer: Address, m: MinedTx, vout = 0) =>
    send(relayer, { address: a("SableBridge"), abi: SableBridgeAbi, functionName: "proveDeposit", args: [m.blockHash, m.raw, m.proof, m.txIndex, vout] });

  const warp = async (seconds: number) => {
    await pub.request({ method: "evm_increaseTime" as never, params: [seconds] as never });
    await pub.request({ method: "evm_mine" as never });
  };

  return { s, pub, wallet, a, accounts, send, mine, register, attest, proveDeposit, depositAddress, warp, sha256, bytesToHex, sha256d };
}
