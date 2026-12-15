// Governance walk-through for the calls a deploy recorded (deployments/<id>.stage3.json `governorCalls`):
// SableMultisig owners sign one EIP-712 Execute each, anyone submits multisig.execute(governor.propose(...)),
// the guardian's one-time WOTS+ key signs govDigest(id) to queue it, and anyone executes it after the ETA.
import { SableGovernorAbi, SableMultisigAbi, SableOracleAbi, SableRiskConfigAbi } from "@sablehood/abi";
import { govDigest } from "@sablehood/wots";
import {
  concatHex,
  decodeFunctionData,
  encodeFunctionData,
  hashTypedData,
  hexToString,
  recoverTypedDataAddress,
  type Hex,
  type PublicClient,
} from "viem";
import type { GovernorCall } from "@/lib/deployments";

export type Address = `0x${string}`;
type Client = Pick<PublicClient, "readContract" | "getBlock">;

/** SableGovernor.State, in contract order. */
export const PROPOSAL_STATES = ["none", "proposed", "queued", "executed", "cancelled"] as const;
export type ProposalState = (typeof PROPOSAL_STATES)[number];

export interface ProposalSnapshot {
  id: bigint;
  state: ProposalState;
  eta: bigint;
  proposedAt: bigint;
}

export interface CallStatus {
  call: GovernorCall;
  allowed: boolean;
  /** Newest proposal for exactly this (target, calldata), or null when it has never been proposed. */
  proposal: ProposalSnapshot | null;
}

export interface GovernSnapshot {
  blockTimestamp: bigint;
  multisig: Address;
  owners: Address[];
  threshold: bigint;
  nonce: bigint;
  guardianRoot: Hex;
  proposalCount: bigint;
  calls: CallStatus[];
}

/** Proposals scanned from the newest backwards when matching calls (the governor numbers them from 1). */
export const PROPOSAL_SCAN = 64n;

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Newest proposal whose target and calldata equal the call's; cancelled ones count, so the page can offer to propose again. */
export function matchProposal(
  call: GovernorCall,
  proposals: { id: bigint; target: Address; callData: Hex; state: number; eta: bigint; proposedAt: bigint; kind: number }[],
): ProposalSnapshot | null {
  const hit = [...proposals]
    .filter((p) => p.kind === 1 && same(p.target, call.target) && same(p.callData, call.data))
    .sort((x, y) => (x.id > y.id ? -1 : 1))[0];
  if (!hit) return null;
  return { id: hit.id, state: PROPOSAL_STATES[hit.state] ?? "none", eta: hit.eta, proposedAt: hit.proposedAt };
}

export async function readGovern(c: Client, governor: Address, calls: GovernorCall[], blockNumber: bigint): Promise<GovernSnapshot> {
  const g = { address: governor, abi: SableGovernorAbi } as const;
  const at = { blockNumber } as const;
  const [block, multisig, guardianRoot, proposalCount] = await Promise.all([
    c.getBlock({ blockNumber }),
    c.readContract({ ...g, functionName: "multisig", ...at }),
    c.readContract({ ...g, functionName: "guardianRoot", ...at }),
    c.readContract({ ...g, functionName: "proposalCount", ...at }),
  ]);
  const ms = { address: multisig, abi: SableMultisigAbi } as const;
  const first = proposalCount > PROPOSAL_SCAN ? proposalCount - PROPOSAL_SCAN + 1n : 1n;
  const ids: bigint[] = [];
  for (let i = first; i <= proposalCount; i++) ids.push(i);
  const [owners, threshold, nonce, proposals, allowed] = await Promise.all([
    c.readContract({ ...ms, functionName: "getOwners", ...at }),
    c.readContract({ ...ms, functionName: "threshold", ...at }),
    c.readContract({ ...ms, functionName: "nonce", ...at }),
    Promise.all(ids.map((id) => c.readContract({ ...g, functionName: "getProposal", args: [id], ...at }))),
    Promise.all(calls.map((x) => c.readContract({ ...g, functionName: "isAllowed", args: [x.target, x.data.slice(0, 10) as Hex], ...at }))),
  ]);
  const list = proposals.map((p, i) => ({
    id: ids[i]!,
    kind: Number(p.kind),
    state: Number(p.state),
    target: p.target as Address,
    callData: p.callData as Hex,
    eta: BigInt(p.eta),
    proposedAt: BigInt(p.proposedAt),
  }));
  return {
    blockTimestamp: block.timestamp,
    multisig,
    owners: [...owners],
    threshold,
    nonce,
    guardianRoot,
    proposalCount,
    calls: calls.map((call, i) => ({ call, allowed: allowed[i]!, proposal: matchProposal(call, list) })),
  };
}

// ------------------------------------------------------------------ describing a call

/** SableRiskConfig GlobalParam names, in enum order (ISableRiskConfig.sol). */
export const GLOBAL_PARAMS = [
  "SkewFeeCapBps",
  "MaxProfitMultiple",
  "MaxUtilisationBps",
  "LiqFeeBps",
  "LpCooldownSec",
  "MaxExecutionDelaySec",
  "FundingK",
  "FundingMaxRate",
  "BorrowRateAtFullUtil",
  "SequencerGraceSec",
] as const;

const bytes32Name = (b: Hex) => hexToString(b, { size: 32 }).replace(/\0+$/, "");

/** Function name and its key arguments, decoded from the calldata; null when no known ABI matches. */
export function describeCall(data: Hex): { fn: string; args: string } | null {
  for (const abi of [SableRiskConfigAbi, SableOracleAbi]) {
    try {
      const d = decodeFunctionData({ abi, data });
      const a = (d.args ?? []) as readonly unknown[];
      if (d.functionName === "addMarket") return { fn: "addMarket", args: bytes32Name(a[0] as Hex) };
      if (d.functionName === "setGlobalParam") {
        const i = Number(a[0]);
        return { fn: "setGlobalParam", args: `${GLOBAL_PARAMS[i] ?? `#${i}`} = ${String(a[1])}` };
      }
      return { fn: d.functionName, args: a.map((x) => (typeof x === "object" ? "…" : String(x))).join(", ") };
    } catch {
      // not this ABI
    }
  }
  return null;
}

// ------------------------------------------------------------------ multisig step

/** The multisig call that proposes `call` on the governor. */
export function proposeData(call: GovernorCall): Hex {
  return encodeFunctionData({ abi: SableGovernorAbi, functionName: "propose", args: [call.target, call.data] });
}

const DAY = 86_400n;

/**
 * Signature deadline both owners arrive at on their own: the end of the second UTC day after today. Owners
 * signing on the same UTC day sign the same digest without exchanging anything but signatures.
 */
export function signingDeadline(nowSec: bigint): bigint {
  return (nowSec / DAY + 3n) * DAY - 1n;
}

export interface ExecuteMessage {
  target: Address;
  value: bigint;
  data: Hex;
  nonce: bigint;
  deadline: bigint;
}

export const EXECUTE_TYPES = {
  Execute: [
    { name: "target", type: "address" },
    { name: "value", type: "uint256" },
    { name: "data", type: "bytes" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
} as const;

/** EIP-712 typed data for SableMultisig.executeDigest (domain "SableMultisig", version "1"). */
export function executeTypedData(chainId: number, multisig: Address, message: ExecuteMessage) {
  return {
    domain: { name: "SableMultisig", version: "1", chainId, verifyingContract: multisig },
    types: EXECUTE_TYPES,
    primaryType: "Execute" as const,
    message,
  };
}

export function executeDigestLocal(chainId: number, multisig: Address, message: ExecuteMessage): Hex {
  return hashTypedData(executeTypedData(chainId, multisig, message));
}

/** 65-byte r‖s‖v with v in {27, 28}, as SableMultisig (OpenZeppelin ECDSA) accepts. Null when malformed. */
export function normalizeSignature(sig: string): Hex | null {
  const s = sig.trim().toLowerCase();
  if (!/^0x[0-9a-f]{130}$/.test(s)) return null;
  const v = parseInt(s.slice(130), 16);
  if (v === 27 || v === 28) return s as Hex;
  if (v === 0 || v === 1) return `${s.slice(0, 130)}${(v + 27).toString(16)}` as Hex;
  return null;
}

export interface OwnerSignature {
  signer: Address;
  sig: Hex;
}

/** Recovers the signer of an Execute signature; null when it is malformed or not from one of `owners`. */
export async function checkOwnerSignature(
  chainId: number,
  multisig: Address,
  message: ExecuteMessage,
  sig: string,
  owners: readonly Address[],
): Promise<OwnerSignature | null> {
  const s = normalizeSignature(sig);
  if (!s) return null;
  try {
    const signer = await recoverTypedDataAddress({ ...executeTypedData(chainId, multisig, message), signature: s });
    return owners.some((o) => same(o, signer)) ? { signer, sig: s } : null;
  } catch {
    return null;
  }
}

/** Signatures concatenated with signers strictly ascending, one per signer, as SableMultisig requires. */
export function packSignatures(sigs: readonly OwnerSignature[]): Hex {
  const bySigner = new Map<string, OwnerSignature>();
  for (const s of sigs) bySigner.set(s.signer.toLowerCase(), s);
  const sorted = [...bySigner.values()].sort((a, b) => (BigInt(a.signer) < BigInt(b.signer) ? -1 : 1));
  return sorted.length ? concatHex(sorted.map((s) => s.sig)) : "0x";
}

// ------------------------------------------------------------------ guardian step

/** govDigest computed here (@sablehood/wots, KAT-locked), to compare with SableGovernor.govDigest(id). */
export function localGovDigest(chainId: number, governor: Address, id: bigint, call: GovernorCall, eta: bigint): Hex {
  return govDigest({ chainId, governor, proposalId: id, target: call.target, callData: call.data, eta });
}

export function readGovDigest(c: Pick<PublicClient, "readContract">, governor: Address, id: bigint, blockNumber: bigint): Promise<Hex> {
  return c.readContract({ address: governor, abi: SableGovernorAbi, functionName: "govDigest", args: [id], blockNumber });
}

export function readGuardianUsed(c: Pick<PublicClient, "readContract">, governor: Address, root: Hex, blockNumber: bigint): Promise<bigint[]> {
  return Promise.all(
    [0n, 1n, 2n, 3n].map((w) => c.readContract({ address: governor, abi: SableGovernorAbi, functionName: "usedBitmap", args: [root, w], blockNumber })),
  );
}

/** What the page offers next for one call. */
export type CallStep = "notAllowed" | "propose" | "queue" | "wait" | "execute" | "done";

export function callStep(s: CallStatus, now: bigint): CallStep {
  if (!s.allowed) return "notAllowed";
  const p = s.proposal;
  if (!p || p.state === "cancelled" || p.state === "none") return "propose";
  if (p.state === "executed") return "done";
  if (p.state === "proposed") return now < p.eta ? "queue" : "propose";
  return now < p.eta ? "wait" : "execute";
}
