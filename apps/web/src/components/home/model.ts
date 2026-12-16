// Data for the home page's pictures, computed from the records the code already owns: the deployment record, the
// WOTS+ constants, the perps maths and the genesis header. Nothing here is typed in by hand except the stated
// inputs of the labelled trading example.
import { MARKETS, launchCopy, risk } from "@/config";
import { RAW_DEPLOYMENTS } from "@/generated/deployments";
import { GENESIS_HASH, GENESIS_HEADER_HEX, GENESIS_HEIGHT, formatHeaderTime, parseHeader } from "@/lib/btcHeader";
import { activeChainConfig } from "@/lib/chains";
import { contractAddress, type Deployment } from "@/lib/deployments";
import { SATS_PER_BTC, formatInteger, formatUnits } from "@/lib/format";
import { FEE_SPLIT_LP_BPS, WAD, feeSplit, inverseNotional, inversePnl, maxPayoutReserve, cappedPnl, tradeFee } from "@sablehood/perps-math";
import { H_TREE, LEAVES, LEN, STEPS, W } from "@sablehood/wots";

// ---------------------------------------------------------------------------------------------------------------
// S1: the denomination ruler. Nine place values, 10^0 to 10^-8 BTC.
// ---------------------------------------------------------------------------------------------------------------

export interface PlaceValue {
  /** BTC as a decimal string: "1", "0.1" … "0.00000001". */
  btc: string;
  /** The same amount in sats, grouped: "100,000,000" … "1". */
  sats: string;
  satsValue: bigint;
}

export function placeValues(): PlaceValue[] {
  const out: PlaceValue[] = [];
  for (let sats = SATS_PER_BTC; sats >= 1n; sats /= 10n) {
    out.push({ btc: formatUnits(sats, 8, { minFraction: 0 }), sats: formatInteger(sats), satsValue: sats });
  }
  return out;
}

/** The digits of 1 BTC counted in sats ("100000000"), for the readout's digit cells. */
export const SAT_DIGITS = SATS_PER_BTC.toString();

// ---------------------------------------------------------------------------------------------------------------
// S2: the deployment register on a block-height axis.
// ---------------------------------------------------------------------------------------------------------------

export interface RegisterEntry {
  key: string;
  name: string;
  line: string;
  href: string;
  contract: string;
  live: boolean;
  address: `0x${string}` | null;
  /** Deploy block from the record, when the contract is deployed. */
  block: bigint | null;
  /** The address the deploy plan predicts for a contract not deployed yet. */
  predicted: string | null;
  /** 0..1 along the deployed span of the axis (by block), null when not deployed. */
  at: number | null;
}

const isAddress = (v: unknown): v is `0x${string}` => typeof v === "string" && /^0x[0-9a-fA-F]{40}$/.test(v);

/** Addresses the deploy plan predicts (`plan.predicted` in the record). Read only to label what is not deployed. */
function predictedAddress(chainId: number, name: string): string | null {
  const raw = RAW_DEPLOYMENTS[String(chainId)] as { plan?: { predicted?: Record<string, unknown> } } | undefined;
  const v = raw?.plan?.predicted?.[name];
  return isAddress(v) ? v : null;
}

export function registerEntries(deployment: Deployment | null, chainId: number): RegisterEntry[] {
  const rows = launchCopy.home.suite.map((p) => {
    const address = contractAddress(p.contract, chainId);
    const rec = deployment?.contracts[p.contract];
    const block = address && rec?.block ? BigInt(rec.block) : null;
    return {
      ...p,
      live: address !== null,
      address,
      block,
      predicted: address ? null : predictedAddress(chainId, p.contract),
      at: null as number | null,
    };
  });
  const blocks = rows.flatMap((r) => (r.block === null ? [] : [r.block]));
  if (blocks.length) {
    const first = blocks.reduce((a, b) => (b < a ? b : a));
    const last = blocks.reduce((a, b) => (b > a ? b : a));
    const span = last - first;
    for (const r of rows) {
      if (r.block === null) continue;
      r.at = span === 0n ? 0 : Number(((r.block - first) * 1_000_000n) / span) / 1_000_000;
    }
  }
  // Order of the register: the order the chain deployed them; parts not deployed come last.
  return rows.sort((a, b) => {
    if (a.block === null && b.block === null) return 0;
    if (a.block === null) return 1;
    if (b.block === null) return -1;
    return a.block < b.block ? -1 : a.block > b.block ? 1 : 0;
  });
}

/** Round-block ticks under the axis: every `step` blocks between the first and last deploy block. */
export function axisTicks(entries: RegisterEntry[], step = 10_000n): { step: bigint; at: number[] } {
  const blocks = entries.flatMap((e) => (e.block === null ? [] : [e.block]));
  if (blocks.length < 2) return { step, at: [] };
  const first = blocks.reduce((a, b) => (b < a ? b : a));
  const last = blocks.reduce((a, b) => (b > a ? b : a));
  const span = last - first;
  const at: number[] = [];
  for (let b = ((first + step - 1n) / step) * step; b <= last; b += step) at.push(Number(((b - first) * 10_000n) / span) / 10_000);
  return { step, at };
}

export function explorerHost(): string {
  return activeChainConfig.explorer.value.replace(/^https?:\/\//, "").replace(/\/$/, "");
}

// ---------------------------------------------------------------------------------------------------------------
// S3: the key tree. LEAVES one-time keys in a Merkle tree of height H_TREE; each key is LEN WOTS+ chains of
// STEPS hash steps (W = 16).
// ---------------------------------------------------------------------------------------------------------------

export const TREE = {
  leaves: LEAVES,
  height: H_TREE,
  chains: LEN,
  steps: STEPS,
  w: W,
  /** The leaf drawn as used. An example position, said so in its label. */
  burnedLeaf: 37,
  /** Two signatures on a withdrawal: the wallet's and one hash key's. */
  signers: 2,
  exitDelaySec: risk.vault.exitDelay,
} as const;

/** Geometry of the tree drawing, in viewBox units: 2 units per leaf, one row per level. */
export const TREE_GEOM = { width: TREE.leaves * 2, row: 40, tick: 56, subtreeLevels: 4 } as const;

/** x of node `j` on level `d` (0 = root, height = leaves). */
export function nodeX(d: number, j: number): number {
  return ((j + 0.5) * TREE_GEOM.width) / 2 ** d;
}

/** Edges of the top of the tree (root down to the level where the repeated subtrees start), as one path. */
export function treeTopPath(): string {
  const top = TREE.height - TREE_GEOM.subtreeLevels;
  const parts: string[] = [];
  for (let d = 0; d < top; d++) {
    for (let j = 0; j < 2 ** d; j++) {
      const x = nodeX(d, j);
      const y = d * TREE_GEOM.row;
      parts.push(`M${x} ${y}L${nodeX(d + 1, 2 * j)} ${y + TREE_GEOM.row}M${x} ${y}L${nodeX(d + 1, 2 * j + 1)} ${y + TREE_GEOM.row}`);
    }
  }
  return parts.join("");
}

/** One repeated subtree (2^subtreeLevels leaves), drawn at the origin, with each leaf's tick under it. */
export function subtreePath(): { edges: string; ticks: string; width: number } {
  const L = TREE_GEOM.subtreeLevels;
  const width = 2 ** L * 2;
  const x = (d: number, j: number) => ((j + 0.5) * width) / 2 ** d;
  const edges: string[] = [];
  for (let d = 0; d < L; d++) {
    for (let j = 0; j < 2 ** d; j++) {
      const y = d * TREE_GEOM.row;
      edges.push(`M${x(d, j)} ${y}L${x(d + 1, 2 * j)} ${y + TREE_GEOM.row}M${x(d, j)} ${y}L${x(d + 1, 2 * j + 1)} ${y + TREE_GEOM.row}`);
    }
  }
  const ticks: string[] = [];
  for (let j = 0; j < 2 ** L; j++) ticks.push(`M${x(L, j)} ${L * TREE_GEOM.row}v${TREE_GEOM.tick}`);
  return { edges: edges.join(""), ticks: ticks.join(""), width };
}

/** The path from one leaf to the root: the nodes a signature's authentication path climbs through. */
export function leafToRoot(leaf: number): string {
  const pts: string[] = [];
  for (let d = TREE.height; d >= 0; d--) pts.push(`${nodeX(d, leaf >> (TREE.height - d))} ${d * TREE_GEOM.row}`);
  return `M${pts.join("L")}`;
}

// ---------------------------------------------------------------------------------------------------------------
// S4: trader versus pool for one example position, with the contract maths in @sablehood/perps-math.
// Inverse BTC-USD: size and prices are USD × 1e18; amounts are sats.
// ---------------------------------------------------------------------------------------------------------------

export const LEDGER_INPUTS = {
  sizeUsd: 10_000n,
  marginSats: 2_000_000n,
  entryUsd: 100_000n,
  exitUsd: 110_000n,
} as const;

export interface Ledger {
  inputs: { size: string; margin: string; entry: string; exit: string; feeBps: number; cap: number };
  trader: { margin: bigint; fees: bigint; pnl: bigint; returned: bigint };
  pool: { reserved: bigint; feeShare: bigint; pays: bigint; net: bigint; lpShareBps: bigint };
}

export function exampleLedger(): Ledger {
  const feeBps = BigInt(risk.perps.feeBps.btc.value);
  const cap = BigInt(risk.perps.maxProfitMultiple.value);
  const size = LEDGER_INPUTS.sizeUsd * WAD;
  const entry = LEDGER_INPUTS.entryUsd * WAD;
  const exit = LEDGER_INPUTS.exitUsd * WAD;
  const openFee = tradeFee(inverseNotional(size, entry), feeBps);
  const collateral = LEDGER_INPUTS.marginSats - openFee;
  const reserved = maxPayoutReserve(collateral, cap);
  const profit = cappedPnl(inversePnl(true, size, entry, exit), reserved);
  const closeFee = tradeFee(inverseNotional(size, exit), feeBps);
  const lp = feeSplit(openFee).lp + feeSplit(closeFee).lp;
  const fees = openFee + closeFee;
  return {
    inputs: {
      size: formatInteger(LEDGER_INPUTS.sizeUsd),
      margin: formatInteger(LEDGER_INPUTS.marginSats),
      entry: formatInteger(LEDGER_INPUTS.entryUsd),
      exit: formatInteger(LEDGER_INPUTS.exitUsd),
      feeBps: Number(feeBps),
      cap: Number(cap),
    },
    trader: { margin: LEDGER_INPUTS.marginSats, fees: -fees, pnl: profit, returned: collateral + profit - closeFee },
    pool: { reserved, feeShare: lp, pays: -profit, net: lp - profit, lpShareBps: FEE_SPLIT_LP_BPS },
  };
}

/** Whether the BTC-USD market is listed: the deploy record or the market config, never assumed. */
export function btcUsdListed(deployment: Deployment | null, chainId: number): boolean {
  const m = MARKETS[chainId]?.find((x) => x.id === "BTC-USD");
  return Boolean(deployment?.perps?.marketsListed || m?.enabled);
}

// ---------------------------------------------------------------------------------------------------------------
// S5: the genesis header, field by field, with each field's width in bytes.
// ---------------------------------------------------------------------------------------------------------------

export type HeaderFieldKey = "version" | "prev" | "merkle" | "time" | "bits" | "nonce";

export interface HeaderField {
  key: HeaderFieldKey;
  bytes: number;
  /** The field's bytes as they sit in the header (serialised order). */
  hex: string;
  /** The parsed value, as a person reads it. */
  value: string;
}

export function genesisFields(): { fields: HeaderField[]; hash: string; height: number; time: string } {
  const h = parseHeader(GENESIS_HEADER_HEX);
  const layout: [HeaderFieldKey, number, string][] = [
    ["version", 4, String(h.version)],
    ["prev", 32, h.prevHash],
    ["merkle", 32, h.merkleRoot],
    ["time", 4, formatHeaderTime(h.time)],
    ["bits", 4, h.bits],
    ["nonce", 4, formatInteger(h.nonce)],
  ];
  let offset = 0;
  const fields = layout.map(([key, bytes, value]) => {
    const hex = GENESIS_HEADER_HEX.slice(offset * 2, (offset + bytes) * 2);
    offset += bytes;
    return { key, bytes, hex, value };
  });
  return { fields, hash: GENESIS_HASH, height: GENESIS_HEIGHT, time: formatHeaderTime(h.time) };
}

// ---------------------------------------------------------------------------------------------------------------
// S1: the fact sheet beside the Launch widget. Roles come from the deployment record (`roles`), never typed here.
// ---------------------------------------------------------------------------------------------------------------

export interface Roles {
  multisig: `0x${string}` | null;
  multisigThreshold: number | null;
  multisigOwners: number | null;
  governor: `0x${string}` | null;
  hasGuardian: boolean;
  timelockSec: number | null;
  feeRecipient: `0x${string}` | null;
  /** True when the fee recipient is none of the record's other role holders. */
  feeRecipientOnlyRole: boolean;
}

export function deploymentRoles(chainId: number): Roles {
  const raw = RAW_DEPLOYMENTS[String(chainId)] as { roles?: Record<string, unknown> } | undefined;
  const r = raw?.roles ?? {};
  const owners = Array.isArray(r.multisigOwners) ? r.multisigOwners.filter(isAddress) : [];
  const feeRecipient = isAddress(r.feeRecipient) ? r.feeRecipient : null;
  const others = Object.entries(r)
    .filter(([k]) => k !== "feeRecipient")
    .flatMap(([, v]) => (Array.isArray(v) ? v : [v]))
    .filter(isAddress)
    .map((a) => a.toLowerCase());
  return {
    multisig: isAddress(r.multisig) ? r.multisig : null,
    multisigThreshold: typeof r.multisigThreshold === "number" ? r.multisigThreshold : null,
    multisigOwners: owners.length || null,
    governor: isAddress(r.governor) ? r.governor : null,
    hasGuardian: typeof r.guardianRoot === "string" && /^0x[0-9a-fA-F]{64}$/.test(r.guardianRoot),
    timelockSec: typeof r.governorStandardDelaySec === "number" ? r.governorStandardDelaySec : null,
    feeRecipient,
    feeRecipientOnlyRole: feeRecipient !== null && !others.includes(feeRecipient.toLowerCase()),
  };
}
