// Deposit address check (section 6.2): the browser derives the P2WSH address from the published keys
// and the account's index, and shows it only when sha256(witnessScript) equals the on-chain scriptHash.
import { deriveDepositAddress, type BtcNetwork, type DepositAddress } from "@sablehood/btc";
import type { Custody } from "./custody";

const ZERO = `0x${"00".repeat(32)}`;

export type AddressCheck =
  | { status: "not-requested" }
  | { status: "awaiting-registration"; index: number }
  | { status: "no-descriptor"; index: number; onChain: string }
  | { status: "match"; index: number; derived: DepositAddress; onChain: string }
  | { status: "mismatch"; index: number; derived: DepositAddress | null; onChain: string; error?: string };

export interface DepositInfo {
  requested: boolean;
  index: number;
  scriptHash: string;
}

export function checkDepositAddress(info: DepositInfo, custody: Custody | null, network: BtcNetwork): AddressCheck {
  if (!info.requested) return { status: "not-requested" };
  const onChain = info.scriptHash.toLowerCase();
  if (onChain === ZERO) return { status: "awaiting-registration", index: info.index };
  if (!custody) return { status: "no-descriptor", index: info.index, onChain };
  let derived: DepositAddress;
  try {
    derived = deriveDepositAddress(custody.xpubs, info.index, network, custody.threshold);
  } catch (e) {
    return { status: "mismatch", index: info.index, derived: null, onChain, error: e instanceof Error ? e.message : String(e) };
  }
  return `0x${derived.scriptHash.toLowerCase()}` === onChain
    ? { status: "match", index: info.index, derived, onChain }
    : { status: "mismatch", index: info.index, derived, onChain };
}

/** BIP-21 URI for the QR code. Amount is left to the depositor. */
export const bitcoinUri = (address: string) => `bitcoin:${address}`;
