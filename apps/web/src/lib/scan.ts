// Exposure check (/scan). An EOA's public key becomes public the first time it signs a transaction that
// lands on chain: anyone can recover it from the signature. We read the nonce (number of transactions sent)
// and whether code is deployed at the address. Verdicts are categorical; no scores, no probabilities.

import { isAddress, getAddress, type PublicClient } from "viem";
import { dualRead, type DualReadResult, type ReadSource } from "./dualRead";

export type ExposureVerdict =
  | { kind: "exposed"; txCount: bigint }
  | { kind: "not-seen" }
  | { kind: "contract" }
  | { kind: "delegated"; txCount: bigint };

export interface ExposureRead {
  nonce: bigint;
  code: `0x${string}` | undefined;
}

export function normalizeScanInput(input: string): `0x${string}` | null {
  const s = input.trim();
  if (!isAddress(s, { strict: false })) return null;
  return getAddress(s);
}

/** EIP-7702 delegation designator: 0xef0100 ‖ address. The EOA key still exists and still signs. */
export function isDelegationCode(code: string | undefined): boolean {
  return !!code && code.toLowerCase().startsWith("0xef0100") && code.length === 2 + 46;
}

export function verdictFrom(read: ExposureRead): ExposureVerdict {
  const hasCode = !!read.code && read.code !== "0x";
  if (hasCode && isDelegationCode(read.code)) return { kind: "delegated", txCount: read.nonce };
  if (hasCode) return { kind: "contract" };
  return read.nonce > 0n ? { kind: "exposed", txCount: read.nonce } : { kind: "not-seen" };
}

export async function readExposure<S extends ReadSource & { client: Pick<PublicClient, "getBlockNumber" | "getTransactionCount" | "getCode"> }>(
  address: `0x${string}`,
  sources: S[],
): Promise<DualReadResult<ExposureRead>> {
  return dualRead(async (s, blockNumber) => {
    const [nonce, code] = await Promise.all([
      s.client.getTransactionCount({ address, blockNumber }),
      s.client.getCode({ address, blockNumber }),
    ]);
    return { nonce: BigInt(nonce), code: code ?? undefined };
  }, sources);
}
