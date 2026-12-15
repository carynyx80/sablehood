import { entropyToMnemonic, mnemonicToEntropy, validateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { type BytesLike, toBytes } from "./bytes.js";

function normalize(phrase: string): string {
  return phrase.normalize("NFKD").trim().toLowerCase().split(/\s+/).join(" ");
}

/** New 24-word English mnemonic from 256 bits of `crypto.getRandomValues` entropy. */
export function generate(): string {
  const entropy = new Uint8Array(32);
  globalThis.crypto.getRandomValues(entropy);
  const phrase = entropyToMnemonic(entropy, wordlist);
  entropy.fill(0);
  return phrase;
}

/** The 32-byte master secret M = the mnemonic's 256-bit entropy (not the BIP-39 PBKDF2 seed). */
export function toEntropy(phrase: string): Uint8Array {
  const p = normalize(phrase);
  if (p.split(" ").length !== 24) throw new Error("expected a 24-word mnemonic");
  if (!validateMnemonic(p, wordlist))
    throw new Error("invalid mnemonic (unknown word or bad checksum)");
  const e = mnemonicToEntropy(p, wordlist);
  if (e.length !== 32) throw new Error("expected 256-bit entropy");
  return e;
}

/** 24-word English mnemonic for a 32-byte master secret. */
export function fromEntropy(M: BytesLike): string {
  return entropyToMnemonic(toBytes(M, 32), wordlist);
}

export const mnemonic = { generate, toEntropy, fromEntropy } as const;
