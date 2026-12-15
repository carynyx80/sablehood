// Stage-2 bridge contracts: generated ABIs (packages/abi, from the forge artifacts) and the addresses
// bundled from deployments/<chainId>.json. Nothing here is hand-written ABI.
import { BtcHeaderRelayAbi } from "@sablehood/abi/generated/BtcHeaderRelay";
import { DepositRegistryAbi } from "@sablehood/abi/generated/DepositRegistry";
import { ReserveLedgerAbi } from "@sablehood/abi/generated/ReserveLedger";
import { SableBridgeAbi } from "@sablehood/abi/generated/SableBridge";
import { SableSatsAbi } from "@sablehood/abi/generated/SableSats";
import type { Deployment } from "@/lib/deployments";

export { BtcHeaderRelayAbi, DepositRegistryAbi, ReserveLedgerAbi, SableBridgeAbi, SableSatsAbi };

export const BRIDGE_CONTRACT_NAMES = ["BtcHeaderRelay", "DepositRegistry", "SableBridge", "SableSats", "ReserveLedger"] as const;
export type BridgeContractName = (typeof BRIDGE_CONTRACT_NAMES)[number];

export interface BridgeAddresses {
  relay: `0x${string}`;
  registry: `0x${string}`;
  bridge: `0x${string}`;
  sats: `0x${string}`;
  ledger: `0x${string}`;
  /** lowest deploy block of the bridge contracts, when the deployment file records it (event scans start here) */
  fromBlock: bigint;
}

/** Addresses of the full bridge stack, or null when any of them is missing from the deployment. */
export function bridgeAddresses(d: Deployment | null): BridgeAddresses | null {
  if (!d) return null;
  const c = d.contracts;
  const pick = (n: BridgeContractName) => c[n]?.address ?? null;
  const relay = pick("BtcHeaderRelay");
  const registry = pick("DepositRegistry");
  const bridge = pick("SableBridge");
  const sats = pick("SableSats");
  const ledger = pick("ReserveLedger");
  if (!relay || !registry || !bridge || !sats || !ledger) return null;
  const blocks = BRIDGE_CONTRACT_NAMES.map((n) => c[n]?.block)
    .filter((b): b is string => b !== undefined && /^\d+$/.test(b))
    .map((b) => BigInt(b));
  const fromBlock = blocks.length ? blocks.reduce((m, b) => (b < m ? b : m)) : 0n;
  return { relay, registry, bridge, sats, ledger, fromBlock };
}

/** SableBridge.DepositState */
export const DEPOSIT_STATE = ["none", "minted", "queued", "overcap", "refunded"] as const;
export type DepositState = (typeof DEPOSIT_STATE)[number];
/** SableBridge.WithdrawalState */
export const WITHDRAWAL_STATE = ["none", "pending", "paid"] as const;
export type WithdrawalState = (typeof WITHDRAWAL_STATE)[number];
/** SableBridge.MintBlocker */
export const MINT_BLOCKER = ["none", "paused", "withdrawalOverdue", "rateLimit", "supplyCap", "reserveUnhealthy"] as const;
export type MintBlocker = (typeof MINT_BLOCKER)[number];

export const depositState = (n: number): DepositState => DEPOSIT_STATE[n] ?? "none";
export const withdrawalState = (n: number): WithdrawalState => WITHDRAWAL_STATE[n] ?? "none";
export const mintBlocker = (n: number): MintBlocker => MINT_BLOCKER[n] ?? "none";
