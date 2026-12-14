import { describe, expect, it } from "vitest";
import { encodeFunctionData, toEventSelector, toFunctionSelector, type AbiEvent } from "viem";
import * as gen from "../src/generated/index";
import { SableBridgeAbi, ReserveLedgerAbi, DepositRegistryAbi, PendingSablePerpsAbi, PendingSableVaultAbi } from "../src/index";

describe("generated ABIs", () => {
  it("covers the bridge stack", () => {
    for (const n of ["SableBridge", "BtcHeaderRelay", "DepositRegistry", "ReserveLedger", "SableSats", "SableOracle", "SablePool", "SableRiskConfig", "SableGovernor"]) {
      expect(gen.GENERATED_CONTRACTS).toContain(n);
    }
  });

  it("is usable by viem with full type inference", () => {
    const data = encodeFunctionData({
      abi: ReserveLedgerAbi,
      functionName: "attest",
      args: [100n, `0x${"11".repeat(32)}`, 5n, `0x${"22".repeat(32)}`],
    });
    expect(data.slice(0, 10)).toBe(toFunctionSelector("attest(uint256,bytes32,uint256,bytes32)"));
    const reg = encodeFunctionData({ abi: DepositRegistryAbi, functionName: "registerScript", args: ["0x0000000000000000000000000000000000000001", 0, `0x${"33".repeat(32)}`] });
    expect(reg.length).toBe(2 + 8 + 64 * 3);
  });

  it("has the bridge events the indexer subscribes to", () => {
    const names = SableBridgeAbi.filter((x) => x.type === "event").map((x) => x.name);
    expect(names).toEqual(expect.arrayContaining(["Deposited", "DepositRecorded", "DepositQueued", "WithdrawalRequested", "WithdrawalPaid"]));
  });
});

describe("pending ABIs", () => {
  it("match the spec'd vault event signatures (Q7.2)", () => {
    const ev = (n: string) => PendingSableVaultAbi.find((x) => x.type === "event" && x.name === n) as AbiEvent;
    expect(toEventSelector(ev("ExitRequested"))).toBe(toEventSelector("ExitRequested(address,uint64,address,uint64,uint64)"));
    expect(toEventSelector(ev("KeyUsed"))).toBe(toEventSelector("KeyUsed(bytes32,uint32,uint8)"));
  });

  it("agree with generated artifacts once they exist", () => {
    const pairs: [string, readonly unknown[]][] = [["SableVault", PendingSableVaultAbi], ["SablePerps", PendingSablePerpsAbi]];
    for (const [name, pending] of pairs) {
      const real = (gen as Record<string, unknown>)[`${name}Abi`] as readonly AbiEvent[] | undefined;
      if (!real) continue; // contract not written yet: nothing to compare
      const realSigs = new Set(real.filter((x) => x.type === "event").map((e) => toEventSelector(e)));
      for (const e of pending.filter((x): x is AbiEvent => (x as AbiEvent).type === "event")) {
        expect(realSigs.has(toEventSelector(e)), `${name}.${e.name} differs from the generated ABI`).toBe(true);
      }
    }
  });
});
