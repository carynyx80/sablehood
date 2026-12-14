import { TAGS } from "./constants.js";
import {
  type BytesLike,
  type Hex,
  H,
  addressBytes,
  concatBytes,
  toBytes,
  toHex,
  u256,
  u32,
  utf8,
} from "./bytes.js";

export interface Seeds {
  skSeed: Hex;
  pubSeed: Hex;
}

/** ctx = u256(chainId) ‖ vault(20 bytes) ‖ u32(epoch) — 56 bytes (Q5.3). */
export function ctxBytes(chainId: bigint | number, vault: BytesLike, epoch: number): Uint8Array {
  return concatBytes(u256(chainId), addressBytes(vault), u32(epoch));
}

/**
 * skSeed = H("sablehood/v1/sk-seed" ‖ M ‖ ctx), pubSeed = H("sablehood/v1/pub-seed" ‖ M ‖ ctx).
 * `M` is the 32-byte master secret (BIP-39 entropy, not the PBKDF2 seed). `vault` is the contract
 * the tree is bound to (the vault, or the perps contract for margin accounts).
 */
export function deriveSeeds(
  M: BytesLike,
  chainId: bigint | number,
  vault: BytesLike,
  epoch: number,
): Seeds {
  const m = toBytes(M, 32);
  const ctx = ctxBytes(chainId, vault, epoch);
  return {
    skSeed: toHex(H(utf8(TAGS.skSeed), m, ctx)),
    pubSeed: toHex(H(utf8(TAGS.pubSeed), m, ctx)),
  };
}
