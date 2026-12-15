import { describe, expect, it } from "vitest";
import { PROOF_VECTORS } from "@/generated/proofVectors";
import { outcomeOf, runLocal, summarize, verifyOnChain } from "@/lib/vault/vectors";

describe("proof vectors", () => {
  it("all 28 pass in this runtime", () => {
    const r = runLocal(PROOF_VECTORS);
    expect(summarize(r)).toEqual({ pass: 28, fail: 0, unavailable: 0, total: 28 });
  });
  it("an unanswered verifier is unavailable, never pass", () => {
    expect(outcomeOf(true, null)).toBe("unavailable");
    expect(outcomeOf(false, null)).toBe("unavailable");
    expect(outcomeOf(true, false)).toBe("fail");
    expect(outcomeOf(false, false)).toBe("pass");
    expect(summarize([{ no: 1, expected: true, got: null, outcome: "unavailable" }])).toEqual({ pass: 0, fail: 0, unavailable: 1, total: 1 });
  });
  it("asks the verifier contract with the vector's fields", async () => {
    const v = PROOF_VECTORS[0]!;
    let seen: { functionName?: string; args?: readonly unknown[]; blockNumber?: bigint } = {};
    const client = {
      readContract: async (p: typeof seen) => {
        seen = p;
        return true;
      },
    };
    expect(await verifyOnChain(client as never, "0x00000000000000000000000000000000000000aa", v, 9n)).toBe(true);
    expect(seen.functionName).toBe("verify");
    expect(seen.args).toEqual([v.digest, v.root, v.leaf, v.sig]);
    expect(seen.blockNumber).toBe(9n);
  });
});
