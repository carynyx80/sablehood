import { describe, expect, it } from "vitest";
import { BaseError, CallExecutionError, ContractFunctionExecutionError, ContractFunctionRevertedError, RawContractError, UserRejectedRequestError, encodeErrorResult } from "viem";
import { SableVaultAbi } from "@sablehood/abi";
import { isUserRejection, revertName, shortError } from "@/lib/vault/errors";

const data = encodeErrorResult({ abi: SableVaultAbi, errorName: "KeyAlreadyUsed", args: [`0x${"ab".repeat(32)}`, 7] });

describe("revertName", () => {
  it("reads a decoded contract revert", () => {
    const e = new ContractFunctionExecutionError(new ContractFunctionRevertedError({ abi: SableVaultAbi, data, functionName: "withdraw" }), {
      abi: SableVaultAbi,
      functionName: "withdraw",
      args: [],
    });
    expect(revertName(e)).toBe("KeyAlreadyUsed");
  });
  it("decodes raw revert data from an eth_call error", () => {
    const e = new CallExecutionError(new RawContractError({ data }), { account: undefined, to: "0x00000000000000000000000000000000000000c1" } as never);
    expect(revertName(e)).toBe("KeyAlreadyUsed");
  });
  it("returns null without revert data", () => {
    expect(revertName(new Error("x"))).toBeNull();
    expect(revertName(new BaseError("plain"))).toBeNull();
    expect(revertName(new CallExecutionError(new RawContractError({ data: "0xdeadbeef" }), {} as never))).toBeNull();
  });
});

describe("wallet errors", () => {
  it("recognises a declined request", () => {
    expect(isUserRejection(new UserRejectedRequestError(new Error("no")))).toBe(true);
    expect(isUserRejection({ code: 4001 })).toBe(true);
    expect(isUserRejection(new Error("other"))).toBe(false);
  });
  it("shortens messages", () => {
    expect(shortError(new BaseError("short one", { details: "long tail" }))).toBe("short one");
    expect(shortError(new Error("first\nsecond"))).toBe("first");
    expect(shortError("text")).toBe("text");
  });
});
