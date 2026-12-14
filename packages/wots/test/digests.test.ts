import { describe, expect, it } from "vitest";
import type { Address } from "viem";
import {
  CANCEL_TAG,
  GOV_TAG,
  MARGIN_CANCEL_TAG,
  MARGIN_ROTATE_TAG,
  MARGIN_WITHDRAW_TAG,
  ROTATE_TAG,
  WITHDRAW_TAG,
  cancelDigest,
  govDigest,
  marginCancelDigest,
  marginRotateDigest,
  marginWithdrawDigest,
  rotateDigest,
  withdrawDigest,
  type Hex,
} from "../src/index.js";
import { loadKat } from "./helpers.js";

type Row = Record<string, string | number | string[]>;
const d = loadKat<Record<string, Row[]> & { tags: Record<string, { string: string; hash: Hex }> }>(
  "digests.json",
);

const A = (x: unknown) => x as Address;
const X = (x: unknown) => x as Hex;
const N = (x: unknown) => BigInt(x as string | number);

describe("kat/digests.json", () => {
  it("tag hashes", () => {
    expect(d.tags.WITHDRAW_TAG!.hash).toBe(WITHDRAW_TAG);
    expect(d.tags.ROTATE_TAG!.hash).toBe(ROTATE_TAG);
    expect(d.tags.CANCEL_TAG!.hash).toBe(CANCEL_TAG);
    expect(d.tags.MARGIN_WITHDRAW_TAG!.hash).toBe(MARGIN_WITHDRAW_TAG);
    expect(d.tags.MARGIN_ROTATE_TAG!.hash).toBe(MARGIN_ROTATE_TAG);
    expect(d.tags.MARGIN_CANCEL_TAG!.hash).toBe(MARGIN_CANCEL_TAG);
    expect(d.tags.GOV_TAG!.hash).toBe(GOV_TAG);
  });

  const w = (r: Row) => ({
    chainId: N(r.chainId),
    account: A(r.account),
    root: X(r.root),
    token: A(r.token),
    to: A(r.to),
    amount: N(r.amount),
    leaf: r.leaf as number,
  });
  const ro = (r: Row) => ({
    chainId: N(r.chainId),
    account: A(r.account),
    oldRoot: X(r.oldRoot),
    newRoot: X(r.newRoot),
  });
  const c = (r: Row) => ({
    chainId: N(r.chainId),
    account: A(r.account),
    root: X(r.root),
    exitNonce: N(r.exitNonce),
  });

  it("withdrawDigest", () => {
    expect(d.withdraw!.length).toBe(3);
    for (const r of d.withdraw!)
      expect(withdrawDigest({ vault: A(r.vault), ...w(r) })).toBe(r.digest);
  });
  it("rotateDigest", () => {
    expect(d.rotate!.length).toBe(2);
    for (const r of d.rotate!) expect(rotateDigest({ vault: A(r.vault), ...ro(r) })).toBe(r.digest);
  });
  it("cancelDigest", () => {
    expect(d.cancel!.length).toBe(2);
    for (const r of d.cancel!) expect(cancelDigest({ vault: A(r.vault), ...c(r) })).toBe(r.digest);
  });
  it("marginWithdrawDigest", () => {
    expect(d.marginWithdraw!.length).toBe(3);
    for (const r of d.marginWithdraw!)
      expect(marginWithdrawDigest({ perps: A(r.perps), ...w(r) })).toBe(r.digest);
  });
  it("marginRotateDigest", () => {
    expect(d.marginRotate!.length).toBe(2);
    for (const r of d.marginRotate!)
      expect(marginRotateDigest({ perps: A(r.perps), ...ro(r) })).toBe(r.digest);
  });
  it("marginCancelDigest", () => {
    expect(d.marginCancel!.length).toBe(2);
    for (const r of d.marginCancel!)
      expect(marginCancelDigest({ perps: A(r.perps), ...c(r) })).toBe(r.digest);
  });
  it("govDigest", () => {
    expect(d.governor!.length).toBe(2);
    for (const r of d.governor!) {
      expect(
        govDigest({
          chainId: N(r.chainId),
          governor: A(r.governor),
          proposalId: N(r.proposalId),
          target: A(r.target),
          callData: X(r.callData),
          eta: N(r.eta),
        }),
      ).toBe(r.digest);
    }
  });
  it("vault and margin digests differ for identical inputs (domain separation)", () => {
    const r = d.withdraw![0]!;
    expect(withdrawDigest({ vault: A(r.vault), ...w(r) })).not.toBe(
      marginWithdrawDigest({ perps: A(r.vault), ...w(r) }),
    );
  });
});
