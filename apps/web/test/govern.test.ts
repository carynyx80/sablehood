import { SableGovernorAbi, SableRiskConfigAbi } from "@sablehood/abi";
import { decodeFunctionData, encodeFunctionData, stringToHex, type AbiParameter } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import {
  callStep,
  checkOwnerSignature,
  describeCall,
  executeDigestLocal,
  executeTypedData,
  matchProposal,
  normalizeSignature,
  packSignatures,
  proposeData,
  signingDeadline,
  type CallStatus,
} from "@/lib/govern/govern";

const RC = "0x6800F991514BFF21947Bf7B519dE7E9b38F95D2B" as const;
const GOV = "0xb18C33FD34E27397318dDc56B08c9A63DDE9c343" as const;
const MS = "0x78b56Dcc7b5165F7fd6aB4A406c1120A0Cf707AF" as const;

// Zero-valued arguments for any ABI input (structs included), so calldata can be built from the ABI alone.
function zero(p: AbiParameter): unknown {
  if (p.type === "tuple") {
    const comps = (p as { components: readonly AbiParameter[] }).components;
    return Object.fromEntries(comps.map((c) => [c.name!, zero(c)]));
  }
  if (p.type.startsWith("uint") || p.type.startsWith("int")) return 0n;
  if (p.type === "bool") return false;
  if (p.type === "address") return "0x0000000000000000000000000000000000000000";
  if (p.type === "bytes32") return `0x${"00".repeat(32)}`;
  if (p.type.endsWith("[]")) return [];
  return "0x";
}
const addMarketFn = SableRiskConfigAbi.find((x) => x.type === "function" && x.name === "addMarket")!;
const addMarketArgs = (addMarketFn as { inputs: readonly AbiParameter[] }).inputs.map(zero);
addMarketArgs[0] = stringToHex("BTC-USD", { size: 32 });
const addMarket = encodeFunctionData({ abi: SableRiskConfigAbi, functionName: "addMarket", args: addMarketArgs as never });
const setDelay = encodeFunctionData({ abi: SableRiskConfigAbi, functionName: "setGlobalParam", args: [5, 3600n] });

describe("governor calls", () => {
  it("describes the stage-3 calls", () => {
    expect(describeCall(addMarket)).toEqual({ fn: "addMarket", args: "BTC-USD" });
    expect(describeCall(setDelay)).toEqual({ fn: "setGlobalParam", args: "MaxExecutionDelaySec = 3600" });
    expect(describeCall("0xdeadbeef")).toBeNull();
  });

  it("wraps a call in governor.propose", () => {
    const d = decodeFunctionData({ abi: SableGovernorAbi, data: proposeData({ target: RC, data: setDelay }) });
    expect(d.functionName).toBe("propose");
    expect(d.args).toEqual([RC, setDelay]);
  });

  it("matches the newest proposal with the same target and calldata", () => {
    const base = { target: RC, eta: 100n, proposedAt: 1n, kind: 1 };
    const list = [
      { ...base, id: 1n, callData: addMarket, state: 4 },
      { ...base, id: 2n, callData: setDelay, state: 1 },
      { ...base, id: 3n, callData: addMarket, state: 2 },
      { ...base, id: 4n, target: GOV, callData: addMarket, state: 1 },
    ];
    expect(matchProposal({ target: RC, data: addMarket }, list)).toMatchObject({ id: 3n, state: "queued" });
    expect(matchProposal({ target: RC, data: setDelay }, list)).toMatchObject({ id: 2n, state: "proposed" });
    expect(matchProposal({ target: GOV, data: setDelay }, list)).toBeNull();
  });

  it("walks a call through propose, queue, timelock and execute", () => {
    const call = { target: RC, data: addMarket };
    const at = (state: "proposed" | "queued" | "executed" | "cancelled" | null, eta = 1000n): CallStatus => ({
      call,
      allowed: true,
      proposal: state ? { id: 1n, state, eta, proposedAt: 0n } : null,
    });
    expect(callStep({ ...at(null), allowed: false }, 0n)).toBe("notAllowed");
    expect(callStep(at(null), 0n)).toBe("propose");
    expect(callStep(at("proposed"), 999n)).toBe("queue");
    expect(callStep(at("proposed"), 1000n)).toBe("propose"); // approval window closed: propose again
    expect(callStep(at("queued"), 999n)).toBe("wait");
    expect(callStep(at("queued"), 1000n)).toBe("execute");
    expect(callStep(at("executed"), 0n)).toBe("done");
    expect(callStep(at("cancelled"), 0n)).toBe("propose");
  });
});

describe("multisig signatures", () => {
  const a = privateKeyToAccount(`0x${"11".repeat(32)}`);
  const b = privateKeyToAccount(`0x${"22".repeat(32)}`);
  const stranger = privateKeyToAccount(`0x${"33".repeat(32)}`);
  const owners = [a.address, b.address];
  const message = { target: GOV, value: 0n, data: proposeData({ target: RC, data: addMarket }), nonce: 0n, deadline: 2_000_000_000n };

  it("signs the EIP-712 Execute digest and keeps only owners", async () => {
    const td = executeTypedData(4663, MS, message);
    const sa = await a.signTypedData(td);
    const sx = await stranger.signTypedData(td);
    expect(await checkOwnerSignature(4663, MS, message, sa, owners)).toEqual({ signer: a.address, sig: sa.toLowerCase() });
    expect(await checkOwnerSignature(4663, MS, message, sx, owners)).toBeNull();
    // a signature over another nonce does not recover to an owner for this message
    expect(await checkOwnerSignature(4663, MS, { ...message, nonce: 1n }, sa, owners)).toBeNull();
    expect(executeDigestLocal(4663, MS, message)).not.toBe(executeDigestLocal(4663, MS, { ...message, nonce: 1n }));
  });

  it("packs signatures with signers strictly ascending, one each", async () => {
    const td = executeTypedData(4663, MS, message);
    const sa = { signer: a.address, sig: normalizeSignature(await a.signTypedData(td))! };
    const sb = { signer: b.address, sig: normalizeSignature(await b.signTypedData(td))! };
    const [lo, hi] = BigInt(a.address) < BigInt(b.address) ? [sa, sb] : [sb, sa];
    const packed = packSignatures([hi, lo, hi]);
    expect(packed).toBe(`${lo.sig}${hi.sig.slice(2)}`);
    expect(packed.length).toBe(2 + 2 * 130);
  });

  it("normalises v to 27/28 and refuses malformed signatures", () => {
    const body = "ab".repeat(64);
    expect(normalizeSignature(`0x${body}00`)).toBe(`0x${body}1b`);
    expect(normalizeSignature(`0x${body}1c`)).toBe(`0x${body}1c`);
    expect(normalizeSignature(`0x${body}05`)).toBeNull();
    expect(normalizeSignature("0x1234")).toBeNull();
  });

  it("picks the same deadline all UTC day, at least two days ahead", () => {
    const day = 86_400n;
    const start = 20_000n * day;
    expect(signingDeadline(start)).toBe(signingDeadline(start + day - 1n));
    expect(signingDeadline(start) - (start + day - 1n)).toBeGreaterThanOrEqual(2n * day);
  });
});

describe("mainnet deployment record", () => {
  it("surfaces cbBTC collateral and the two BTC-USD launch calls", async () => {
    const { getDeployment } = await import("@/lib/deployments");
    const { productLive } = await import("@/lib/products");
    const d = getDeployment(4663)!;
    expect(d.perps?.collateral?.toLowerCase()).toBe("0xcec185eb182c47d1ba1efc84e6959e18cd620be4");
    expect(d.perps?.governorCalls.map((c) => describeCall(c.data))).toEqual([
      { fn: "addMarket", args: "BTC-USD" },
      { fn: "setGlobalParam", args: "MaxExecutionDelaySec = 3600" },
    ]);
    expect(d.contracts.SableSats).toBeUndefined();
    expect(productLive("trade", { stage: 1 }, d)).toBe(true);
    expect(productLive("pool", { stage: 1 }, d)).toBe(true);
    expect(productLive("bridge", { stage: 3 }, d)).toBe(false);
  });
});
