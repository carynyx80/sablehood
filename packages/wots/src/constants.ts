/** WOTS+ parameters (Appendix Q, Q5.1). Frozen at sablehood/v1. */
export const N = 32;
export const W = 16;
export const LEN1 = 64;
export const LEN2 = 3;
export const LEN = 67;
export const STEPS = 15;
export const H_TREE = 10;
export const LEAVES = 1024;
export const SIG_BYTES = 4 + 32 + LEN * 32 + H_TREE * 32; // 2500
/** Leaves + internal nodes of the Merkle tree (1,024 + 1,023). */
export const NODE_COUNT = 2 * LEAVES - 1; // 2047

/** Byte offsets inside a signature (Q5.6). */
export const OFF_LEAF = 0;
export const OFF_PUBSEED = 4;
export const OFF_CHAINS = 36;
export const OFF_AUTH = OFF_CHAINS + LEN * 32; // 2180

/** ADRS types (Q5.2). */
export const ADRS_TYPE = {
  CHAIN: 0,
  LEAF_PK: 1,
  TREE_NODE: 2,
  ROOT: 3,
  SECRET: 4,
} as const;

/**
 * Crypto tags (Q4/Q5.3/Q6/section 4.4). FROZEN at sablehood/v1; not part of brand config,
 * a rebrand must never change them. Identical to packages/config/src/crypto-tags.ts.
 */
export const TAGS = {
  skSeed: "sablehood/v1/sk-seed",
  pubSeed: "sablehood/v1/pub-seed",
  withdraw: "sablehood/v1/withdraw",
  rotate: "sablehood/v1/rotate",
  cancel: "sablehood/v1/cancel",
  marginWithdraw: "sablehood/v1/margin-withdraw",
  marginRotate: "sablehood/v1/margin-rotate",
  marginCancel: "sablehood/v1/margin-cancel",
  governor: "sablehood/v1/governor",
} as const;
