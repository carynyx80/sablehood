import { BaseError, ContractFunctionRevertedError, decodeErrorResult, type Abi, type Hex } from "viem";
import { SableVaultAbi } from "@sablehood/abi";

/** Custom error name from a viem error (simulation, call or receipt), or null when it carries none. */
export function revertName(e: unknown, abi: Abi = SableVaultAbi as Abi): string | null {
  if (!(e instanceof BaseError)) return null;
  const reverted = e.walk((x) => x instanceof ContractFunctionRevertedError);
  if (reverted instanceof ContractFunctionRevertedError && reverted.data?.errorName) return reverted.data.errorName;
  let data: Hex | undefined;
  e.walk((x) => {
    const d = (x as { data?: unknown }).data;
    if (typeof d === "string" && /^0x[0-9a-f]{8,}$/i.test(d)) {
      data = d as Hex;
      return true;
    }
    return false;
  });
  if (!data) return null;
  try {
    return decodeErrorResult({ abi, data }).errorName;
  } catch {
    return null;
  }
}

/** True when the wallet reports that the user declined the request (EIP-1193 code 4001). */
export function isUserRejection(e: unknown): boolean {
  if (e instanceof BaseError) {
    return !!e.walk((x) => (x as { code?: unknown }).code === 4001 || (x as { name?: string }).name === "UserRejectedRequestError");
  }
  return (e as { code?: unknown })?.code === 4001;
}

/** First line of an error message, without viem's version footer. */
export function shortError(e: unknown): string {
  if (e instanceof BaseError) return e.shortMessage;
  return e instanceof Error ? e.message.split("\n")[0]! : String(e);
}
