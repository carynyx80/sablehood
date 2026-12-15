import { describe, expect, it } from "vitest";
import { encodeFunctionData, toEventSelector, toFunctionSelector, type AbiEvent } from "viem";
import * as gen from "../src/generated/index";
import { SableBridgeAbi, ReserveLedgerAbi, DepositRegistryAbi, SablePerpsAbi, SableVaultAbi, PqGuardAbi } from "../src/index";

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

describe("PQ core and SablePerps ABIs (final artifacts)", () => {
  const sig = (abi: readonly unknown[], n: string) => {
    const e = (abi as AbiEvent[]).find((x) => x.type === "event" && x.name === n);
    if (!e) throw new Error(`no event ${n}`);
    return toEventSelector(e);
  };

  it("match the spec'd vault event signatures (Q7.2)", () => {
    expect(sig(SableVaultAbi, "ExitRequested")).toBe(toEventSelector("ExitRequested(address,uint64,address,uint64,uint64)"));
    expect(sig(SableVaultAbi, "KeyUsed")).toBe(toEventSelector("KeyUsed(bytes32,uint32,uint8)"));
  });

  it("share the PqGuard events between the vault and the margin accounts", () => {
    const guard = (PqGuardAbi as readonly AbiEvent[]).filter((x) => x.type === "event");
    expect(guard.map((e) => e.name).sort()).toEqual(["ExitCancelled", "ExitExecuted", "ExitRequested", "KeyUsed", "RootRetired", "RootRotated", "RootSet"]);
    for (const e of guard) {
      expect(sig(SableVaultAbi, e.name)).toBe(toEventSelector(e));
      expect(sig(SablePerpsAbi, e.name)).toBe(toEventSelector(e));
    }
  });

  it("have the SablePerps API of docs/perps-integration.md section 9", () => {
    expect(sig(SablePerpsAbi, "OrderRequested")).toBe(
      toEventSelector("OrderRequested(uint256,address,uint256,uint8,bool,uint256,uint256,uint256,uint256)"),
    );
    expect(sig(SablePerpsAbi, "OrderCancelled")).toBe(toEventSelector("OrderCancelled(uint256,address,uint8)"));
    expect(sig(SablePerpsAbi, "Liquidated")).toBe(
      toEventSelector("Liquidated(address,uint256,address,uint256,uint256,int256,uint256,uint256,uint256)"),
    );
    expect(encodeFunctionData({ abi: SablePerpsAbi, functionName: "executeOrder", args: [1n] }).slice(0, 10)).toBe(toFunctionSelector("executeOrder(uint256)"));
    expect(encodeFunctionData({ abi: SablePerpsAbi, functionName: "liquidate", args: ["0x0000000000000000000000000000000000000001", 1n] }).slice(0, 10)).toBe(
      toFunctionSelector("liquidate(address,uint256)"),
    );
    expect(toFunctionSelector("cancelExit(address,uint64,uint32,bytes)")).toBe(
      encodeFunctionData({ abi: SableVaultAbi, functionName: "cancelExit", args: ["0x0000000000000000000000000000000000000001", 1n, 2, "0x"] }).slice(0, 10),
    );
  });

  it("has the reserve-funded provePayout / proveRefund", () => {
    const data = encodeFunctionData({
      abi: SableBridgeAbi,
      functionName: "provePayout",
      args: [[1n], `0x${"11".repeat(32)}`, "0x00", [], 0n, [0], ["0x00"]],
    });
    expect(data.slice(0, 10)).toBe(toFunctionSelector("provePayout(uint256[],bytes32,bytes,bytes32[],uint256,uint32[],bytes[])"));
    expect(toFunctionSelector((SableBridgeAbi as readonly { type: string; name?: string }[]).find((x) => x.name === "proveRefund") as never)).toBe(
      toFunctionSelector("proveRefund(uint256,bytes32,bytes,bytes32[],uint256,uint32,bytes[])"),
    );
  });
});
