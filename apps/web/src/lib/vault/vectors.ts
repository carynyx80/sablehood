import type { Address, Hex, PublicClient } from "viem";
import { WotsVerifierAbi } from "@sablehood/abi";
import { verify } from "@sablehood/wots";
import type { ProofVectorRow } from "@/generated/proofVectors";

// The 28 published vectors (Q10.3): 14 valid and 14 with one bit flipped. A row passes when the verifier's
// answer equals `expected`. A verifier that could not be asked gives "unavailable", never "pass".

export type VectorOutcome = "pass" | "fail" | "unavailable";

export interface VectorResult {
  no: number;
  expected: boolean;
  got: boolean | null;
  outcome: VectorOutcome;
}

export const outcomeOf = (expected: boolean, got: boolean | null): VectorOutcome =>
  got === null ? "unavailable" : got === expected ? "pass" : "fail";

/** Verifies every vector in this browser with @sablehood/wots. */
export function runLocal(rows: readonly ProofVectorRow[]): VectorResult[] {
  return rows.map((v) => {
    const got = verify(v.digest, v.root, v.leaf, v.sig);
    return { no: v.no, expected: v.expected, got, outcome: outcomeOf(v.expected, got) };
  });
}

/** One vector through the deployed verifier's `verify(bytes32,bytes32,uint32,bytes)` via eth_call. */
export function verifyOnChain(client: Pick<PublicClient, "readContract">, verifier: Address, v: ProofVectorRow, blockNumber: bigint): Promise<boolean> {
  return client.readContract({
    address: verifier,
    abi: WotsVerifierAbi,
    functionName: "verify",
    args: [v.digest as Hex, v.root as Hex, v.leaf, v.sig as Hex],
    blockNumber,
  });
}

export interface Summary {
  pass: number;
  fail: number;
  unavailable: number;
  total: number;
}

export function summarize(results: readonly VectorResult[]): Summary {
  const s = { pass: 0, fail: 0, unavailable: 0, total: results.length };
  for (const r of results) s[r.outcome]++;
  return s;
}
