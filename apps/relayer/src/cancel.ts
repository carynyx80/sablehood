// cancelExit relay intake (Q7.2: the one-time WOTS+ signature is the authorization, so anyone may submit).
// Validation here is shape-only; the simulation against the contract is what proves the signature is valid
// and the leaf unused. Nothing is sent unless the simulation succeeds.
import { z } from "zod";
import { encodeFunctionData, getAddress, isAddress, type Address } from "viem";
import { SableVaultAbi } from "@sablehood/abi";
import type { SubmitResult, TxSender } from "./tx/sender";

export const WOTS_SIG_BYTES = 2500;
export const WOTS_LEAVES = 1024;

export const CancelRequest = z.object({
  target: z.enum(["vault", "margin"]),
  account: z.string().refine((a) => isAddress(a, { strict: false }), "not an address"),
  nonce: z.union([z.number().int().nonnegative(), z.string().regex(/^\d+$/)]).transform((v) => BigInt(v)).refine((v) => v < 2n ** 64n, "nonce out of range"),
  leaf: z.number().int().min(0).max(WOTS_LEAVES - 1),
  sig: z.string().regex(new RegExp(`^0x[0-9a-fA-F]{${WOTS_SIG_BYTES * 2}}$`), `sig must be ${WOTS_SIG_BYTES} bytes of 0x-hex`),
});
export type CancelRequest = z.infer<typeof CancelRequest>;

/**
 * cancelExit(account, nonce, leaf, sig) comes from PqGuard, which SableVault and SablePerps (margin) both inherit:
 * one selector for both targets (packages/abi test "PqGuard events shared by the vault and perps").
 */
export const CANCEL_EXIT_ABI = SableVaultAbi;

export function httpStatusFor(r: SubmitResult): number {
  switch (r.status) {
    case "sent": return 202;
    case "rate-limited": return 429;
    case "simulation-failed": return 422;
    case "low-balance":
    case "fee-cap":
    case "send-failed": return 503;
  }
}

/** Handle one intake request. `targets` maps "vault" / "margin" to deployed addresses (null = not deployed). */
export async function relayCancel(
  body: unknown,
  targets: Record<"vault" | "margin", Address | null>,
  sender: TxSender | null,
): Promise<{ status: number; body: unknown }> {
  const parsed = CancelRequest.safeParse(body);
  if (!parsed.success) {
    return { status: 400, body: { error: "invalid-request", issues: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) } };
  }
  const r = parsed.data;
  const to = targets[r.target];
  if (!to || !sender) return { status: 503, body: { error: "not-deployed" } };
  const account = getAddress(r.account);
  const data = encodeFunctionData({ abi: CANCEL_EXIT_ABI, functionName: "cancelExit", args: [account, r.nonce, r.leaf, r.sig as `0x${string}`] });
  const out = await sender.submit({ to, data, label: `cancelExit:${r.target}` }, { rateKey: account.toLowerCase() });
  const status = httpStatusFor(out);
  if (out.status === "sent") return { status, body: { status: "sent", txHash: out.hash } };
  if (out.status === "simulation-failed") return { status, body: { error: "simulation-failed", reason: out.reason } };
  if (out.status === "rate-limited") return { status, body: { error: "rate-limited", retryInMs: out.retryInMs } };
  return { status, body: { error: out.status } };
}
