import { bech32, bech32m, createBase58check } from "@scure/base";
import { HDKey } from "@scure/bip32";
import { BtcError, bytesToHex, concatBytes } from "./bytes.js";
import { sha256 } from "./hash.js";
import { classifyScript, p2wshScriptPubKey, sortedMultiScript, type ScriptType } from "./script.js";

export type BtcNetwork = "mainnet" | "testnet" | "signet" | "regtest";

export const BECH32_HRP: Record<BtcNetwork, string> = { mainnet: "bc", testnet: "tb", signet: "tb", regtest: "bcrt" };

const BASE58_PREFIX: Record<BtcNetwork, { p2pkh: number; p2sh: number }> = {
  mainnet: { p2pkh: 0x00, p2sh: 0x05 },
  testnet: { p2pkh: 0x6f, p2sh: 0xc4 },
  signet: { p2pkh: 0x6f, p2sh: 0xc4 },
  regtest: { p2pkh: 0x6f, p2sh: 0xc4 },
};

/** BIP-32 serialization versions (xpub/xprv, tpub/tprv). */
export const XPUB_VERSIONS = {
  mainnet: { private: 0x0488ade4, public: 0x0488b21e },
  testnet: { private: 0x04358394, public: 0x043587cf },
} as const;

const base58check = createBase58check(sha256);

function decodeSegwit(hrp: string, addr: string): { version: number; program: Uint8Array } {
  if (addr.length > 90) throw new BtcError("address too long");
  if (addr !== addr.toLowerCase() && addr !== addr.toUpperCase()) throw new BtcError("mixed case");
  const lower = addr.toLowerCase();
  const sep = lower.lastIndexOf("1");
  if (sep < 1 || lower.slice(0, sep) !== hrp) throw new BtcError("wrong human-readable part");
  let decoded: { prefix: string; words: number[] } | undefined;
  let variant: "bech32" | "bech32m" | undefined;
  const d0 = bech32.decodeUnsafe(lower, 90);
  if (d0) {
    decoded = d0;
    variant = "bech32";
  } else {
    const d1 = bech32m.decodeUnsafe(lower, 90);
    if (d1) {
      decoded = d1;
      variant = "bech32m";
    }
  }
  if (!decoded || !variant) throw new BtcError("bad bech32 checksum");
  const [version, ...rest] = decoded.words;
  if (version === undefined || version > 16) throw new BtcError("bad witness version");
  const program = bech32.fromWordsUnsafe(rest);
  if (!program) throw new BtcError("bad padding");
  if (program.length < 2 || program.length > 40) throw new BtcError("bad program length");
  if (version === 0 && program.length !== 20 && program.length !== 32) throw new BtcError("bad v0 program length");
  if ((version === 0) !== (variant === "bech32")) throw new BtcError("wrong checksum variant for witness version");
  return { version, program };
}

function encodeSegwit(hrp: string, version: number, program: Uint8Array): string {
  const words = [version, ...bech32.toWords(program)];
  return version === 0 ? bech32.encode(hrp, words, 90) : bech32m.encode(hrp, words, 90);
}

/** Decode an address for `network` into its output script. Throws BtcError if invalid. */
export function addressToScript(address: string, network: BtcNetwork): Uint8Array {
  const hrp = BECH32_HRP[network];
  if (address.toLowerCase().startsWith(hrp + "1")) {
    const { version, program } = decodeSegwit(hrp, address);
    return concatBytes(Uint8Array.of(version === 0 ? 0 : 0x50 + version, program.length), program);
  }
  let payload: Uint8Array;
  try {
    payload = base58check.decode(address);
  } catch {
    throw new BtcError("invalid base58check address");
  }
  if (payload.length !== 21) throw new BtcError("bad base58 payload length");
  const pfx = BASE58_PREFIX[network];
  const hash = payload.subarray(1);
  if (payload[0] === pfx.p2pkh) return concatBytes(Uint8Array.of(0x76, 0xa9, 0x14), hash, Uint8Array.of(0x88, 0xac));
  if (payload[0] === pfx.p2sh) return concatBytes(Uint8Array.of(0xa9, 0x14), hash, Uint8Array.of(0x87));
  throw new BtcError("address version byte does not belong to this network");
}

export function scriptToAddress(script: Uint8Array, network: BtcNetwork): string {
  const hrp = BECH32_HRP[network];
  const op = script[0];
  if (
    script.length >= 4 &&
    op !== undefined &&
    (op === 0 || (op >= 0x51 && op <= 0x60)) &&
    script[1] === script.length - 2
  ) {
    return encodeSegwit(hrp, op === 0 ? 0 : op - 0x50, script.subarray(2));
  }
  const pfx = BASE58_PREFIX[network];
  const t = classifyScript(script);
  if (t === "p2pkh") return base58check.encode(concatBytes(Uint8Array.of(pfx.p2pkh), script.subarray(3, 23)));
  if (t === "p2sh") return base58check.encode(concatBytes(Uint8Array.of(pfx.p2sh), script.subarray(2, 22)));
  throw new BtcError("no address form for script");
}

export interface AddressCheck {
  valid: boolean;
  type?: ScriptType;
  script?: Uint8Array;
  /** true when the script is one SableBridge accepts for withdrawals */
  withdrawable?: boolean;
  error?: string;
}

/** Validate an address (checksum, network prefix, witness version rules). Never throws. */
export function validateAddress(address: string, network: BtcNetwork): AddressCheck {
  try {
    const script = addressToScript(address.trim(), network);
    const type = classifyScript(script);
    return { valid: true, type, script, withdrawable: ["p2wpkh", "p2wsh", "p2tr", "p2pkh", "p2sh"].includes(type) };
  } catch (e) {
    return { valid: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export interface DepositAddress {
  index: number;
  network: BtcNetwork;
  /** derived child keys xpub_k/0/index, in the order of the given xpubs (hex) */
  pubkeys: string[];
  witnessScript: string;
  /** sha256(witnessScript) — the value DepositRegistry stores */
  scriptHash: string;
  scriptPubKey: string;
  address: string;
}

function parseXpub(xpub: string): HDKey {
  const version = xpub.startsWith("tpub") ? XPUB_VERSIONS.testnet : XPUB_VERSIONS.mainnet;
  const key = HDKey.fromExtendedKey(xpub, version);
  if (key.privateKey) throw new BtcError("refusing an extended private key");
  return key;
}

/**
 * Deposit address for account index `index`:
 * P2WSH sortedmulti(2, xpubA/0/index, xpubB/0/index, xpubC/0/index) with BIP-67 key ordering.
 */
export function deriveDepositAddress(
  xpubs: readonly [string, string, string] | readonly string[],
  index: number,
  network: BtcNetwork,
  threshold = 2,
): DepositAddress {
  if (xpubs.length !== 3) throw new BtcError("exactly three xpubs required");
  if (!Number.isInteger(index) || index < 0 || index >= 0x80000000) throw new BtcError("index must be non-hardened");
  const pubkeys = xpubs.map((x) => {
    const pk = parseXpub(x).deriveChild(0).deriveChild(index).publicKey;
    if (!pk) throw new BtcError("derivation failed");
    return pk;
  });
  const ws = sortedMultiScript(threshold, pubkeys);
  const spk = p2wshScriptPubKey(ws);
  return {
    index,
    network,
    pubkeys: pubkeys.map(bytesToHex),
    witnessScript: bytesToHex(ws),
    scriptHash: bytesToHex(sha256(ws)),
    scriptPubKey: bytesToHex(spk),
    address: scriptToAddress(spk, network),
  };
}

/** BIP-32 key fingerprint (hash160(pubkey)[0..4]) of an xpub, as hex. */
export function xpubFingerprint(xpub: string): string {
  const fp = parseXpub(xpub).fingerprint >>> 0;
  return fp.toString(16).padStart(8, "0");
}
