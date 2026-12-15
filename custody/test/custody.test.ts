// Test keys are generated here from fixed seeds and exist only in this test file.
import { describe, expect, it } from "vitest";
import * as btc from "@scure/btc-signer";
import { HDKey } from "@scure/bip32";
import { deriveDepositAddress } from "@sablehood/btc";
import { buildPayout } from "../src/build";
import { checkPayoutPsbt } from "../src/check";
import { Refusal, type PayoutPlan, type PendingFile, type ReserveUtxo } from "../src/types";
import { run } from "../src/cli";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const roots = [1, 2, 3].map((n) => HDKey.fromMasterSeed(new Uint8Array(32).fill(n)));
const xpubs = roots.map((r) => r.publicExtendedKey);
const r0 = deriveDepositAddress(xpubs, 0, "mainnet");
const r1 = deriveDepositAddress(xpubs, 1, "mainnet");
const CHANGE = r1.scriptPubKey;
const ALICE = "0014" + "a1".repeat(20); // p2wpkh
const BOB = Buffer.from(btc.p2tr(roots[1]!.deriveChild(9).publicKey!.slice(1)).script).toString("hex"); // p2tr
const ATTACKER = "0014" + "ee".repeat(20);

const pending: PendingFile = {
  chainId: 4663,
  bridge: "0x00000000000000000000000000000000000000b1",
  blockNumber: "100",
  withdrawals: [
    { id: 4, script: ALICE, sats: 100_000n, maxFeeSats: 2_000n },
    { id: 7, script: BOB, sats: 50_000n, maxFeeSats: 1_500n },
  ],
  reserveScripts: [r0.scriptPubKey, r1.scriptPubKey],
};
const utxos: ReserveUtxo[] = [
  { txid: "11".repeat(32), vout: 0, valueSats: 120_000n, script: r0.scriptPubKey, witnessScript: r0.witnessScript },
  { txid: "22".repeat(32), vout: 3, valueSats: 80_000n, script: r1.scriptPubKey, witnessScript: r1.witnessScript },
];
const opts = { network: "mainnet" as const, maxFeeRateSatVb: 200 };

/** Build a PSBT by hand so tests can produce exactly the malicious shapes the checker must refuse. */
function handPsbt(ins: ReserveUtxo[], outs: { script: string; amount: bigint }[], witnessAmount?: bigint) {
  const tx = new btc.Transaction({ allowUnknownOutputs: true });
  for (const u of ins) tx.addInput({ txid: u.txid, index: u.vout, witnessUtxo: { script: Buffer.from(u.script, "hex"), amount: witnessAmount ?? u.valueSats } });
  for (const o of outs) tx.addOutput({ script: Buffer.from(o.script, "hex"), amount: o.amount });
  return tx.toPSBT();
}
const plan2: PayoutPlan = { payouts: [{ id: 4, vout: 0 }, { id: 7, vout: 1 }] };
const refusal = (f: () => unknown): string => {
  try {
    f();
  } catch (e) {
    if (e instanceof Refusal) return e.problems.join("\n");
    throw e;
  }
  throw new Error("expected a refusal");
};

describe("custody build", () => {
  it("builds a payout that passes its own check and is signable 2-of-3", () => {
    const r = buildPayout(pending, utxos, { ...opts, feeRateSatVb: 5, changeScript: CHANGE });
    expect(r.plan).toEqual(plan2);
    const s = r.summary;
    expect(s.payouts.map((p) => [p.id, p.vout])).toEqual([[4, 0], [7, 1]]);
    for (const p of s.payouts) expect(p.deductedSats <= p.maxFeeSats).toBe(true);
    expect(s.feeSats <= s.feeLimitSats).toBe(true);
    expect(s.change).toHaveLength(1);
    expect(s.text).toContain("PAYOUT CHECK PASSED");

    // two of the three test signers sign; finalisation proves the PSBT carries what hardware signers need
    const tx = btc.Transaction.fromPSBT(r.psbt);
    for (const i of [0, 1]) {
      const idx = i === 0 ? 0 : 1; // utxo 0 = r0 (index 0), utxo 1 = r1 (index 1) after value-desc selection
      for (const signer of [roots[0]!, roots[2]!]) tx.signIdx(signer.deriveChild(0).deriveChild(idx).privateKey!, i);
    }
    tx.finalize();
    expect(tx.extract().length).toBeGreaterThan(200);
  });

  it("puts the fee on the withdrawals within maxFee and pays exact amounts otherwise", () => {
    const r = buildPayout(pending, utxos, { ...opts, feeRateSatVb: 2, changeScript: CHANGE, ids: [7] });
    expect(r.summary.payouts).toHaveLength(1);
    expect(r.summary.payouts[0]!.amountSats).toBe(50_000n - r.summary.payouts[0]!.deductedSats);
    expect(r.summary.inputs).toHaveLength(1);
  });

  it("refuses an undeclared change script, unknown ids and impossible fees", () => {
    expect(refusal(() => buildPayout(pending, utxos, { ...opts, feeRateSatVb: 5, changeScript: ATTACKER }))).toMatch(/change script is not a declared reserve script/);
    expect(refusal(() => buildPayout(pending, utxos, { ...opts, feeRateSatVb: 5, changeScript: CHANGE, ids: [99] }))).toMatch(/withdrawal 99 is not Pending/);
    expect(refusal(() => buildPayout(pending, utxos, { ...opts, feeRateSatVb: 1_000, changeScript: CHANGE }))).toMatch(/cannot pay these withdrawals within their maxFeeSats/);
  });
});

describe("custody check refusals", () => {
  const good = [{ script: ALICE, amount: 99_000n }, { script: BOB, amount: 49_000n }, { script: CHANGE, amount: 200_000n - 148_000n - 1_200n }];

  it("accepts a correct hand-built payout", () => {
    expect(checkPayoutPsbt(handPsbt(utxos, good), pending, utxos, plan2, opts).feeSats).toBe(1_200n);
  });

  it("refuses an output to a script that is neither a withdrawal nor a reserve script", () => {
    const outs = [...good.slice(0, 2), { script: ATTACKER, amount: good[2]!.amount }];
    expect(refusal(() => checkPayoutPsbt(handPsbt(utxos, outs), pending, utxos, plan2, opts))).toMatch(/output 2 pays .* neither a planned withdrawal nor a declared reserve script/);
  });

  it("refuses a payout to the wrong script (exact match required)", () => {
    const outs = [{ script: ATTACKER, amount: 99_000n }, ...good.slice(1)];
    expect(refusal(() => checkPayoutPsbt(handPsbt(utxos, outs), pending, utxos, plan2, opts))).toMatch(/withdrawal 4: output 0 pays .* not the requested/);
  });

  it("refuses underpaying (below sats - maxFee) and overpaying", () => {
    const under = [{ script: ALICE, amount: 97_999n }, good[1]!, { script: CHANGE, amount: good[2]!.amount + 1_001n }];
    expect(refusal(() => checkPayoutPsbt(handPsbt(utxos, under), pending, utxos, plan2, opts))).toMatch(/withdrawal 4: output 0 pays 97999 sats, below the on-chain minimum 98000/);
    const over = [{ script: ALICE, amount: 100_001n }, good[1]!, { script: CHANGE, amount: good[2]!.amount - 1_001n }];
    expect(refusal(() => checkPayoutPsbt(handPsbt(utxos, over), pending, utxos, plan2, opts))).toMatch(/more than the requested 100000/);
  });

  it("refuses a fee above the withdrawals' maxFee and above the fee-rate cap", () => {
    const outs = [good[0]!, good[1]!, { script: CHANGE, amount: good[2]!.amount - 3_000n }]; // fee 4200 > 3500
    expect(refusal(() => checkPayoutPsbt(handPsbt(utxos, outs), pending, utxos, plan2, opts))).toMatch(/fee 4200 sats exceeds the sum of the withdrawals' maxFeeSats \(3500\)/);
    expect(refusal(() => checkPayoutPsbt(handPsbt(utxos, good), pending, utxos, plan2, { network: "mainnet", maxFeeRateSatVb: 1 }))).toMatch(/fee rate .* exceeds the cap/);
  });

  it("refuses inputs that are not listed reserve UTXOs or whose witnessUtxo lies", () => {
    const stranger: ReserveUtxo = { txid: "33".repeat(32), vout: 0, valueSats: 200_000n, script: r0.scriptPubKey };
    expect(refusal(() => checkPayoutPsbt(handPsbt([stranger], good), pending, utxos, plan2, opts))).toMatch(/is not in the reserve UTXO list/);
    expect(refusal(() => checkPayoutPsbt(handPsbt(utxos, good, 1n), pending, utxos, plan2, opts))).toMatch(/witnessUtxo amount 1 differs/);
    const listedButUndeclared: ReserveUtxo = { txid: "44".repeat(32), vout: 1, valueSats: 200_000n, script: ATTACKER };
    expect(refusal(() => checkPayoutPsbt(handPsbt([listedButUndeclared], good), pending, [listedButUndeclared], plan2, opts))).toMatch(/not locked by a declared reserve script/);
  });

  it("refuses inputs from more distinct transactions than provePayout can show (MAX_PREV_TXS)", () => {
    const many: ReserveUtxo[] = Array.from({ length: 65 }, (_, i) => ({ txid: i.toString(16).padStart(64, "0"), vout: 0, valueSats: 3_000n, script: r0.scriptPubKey }));
    const total = many.reduce((s, u) => s + u.valueSats, 0n);
    const outs = [good[0]!, good[1]!, { script: CHANGE, amount: total - good[0]!.amount - good[1]!.amount - 1_200n }];
    expect(refusal(() => checkPayoutPsbt(handPsbt(many, outs), pending, many, plan2, { network: "mainnet" }))).toMatch(/inputs come from 65 different transactions; provePayout accepts at most 64/);
    // 64 funding transactions are fine as far as this rule goes
    const ok = many.slice(0, 64);
    const okTotal = ok.reduce((s, u) => s + u.valueSats, 0n);
    const okOuts = [good[0]!, good[1]!, { script: CHANGE, amount: okTotal - good[0]!.amount - good[1]!.amount - 1_200n }];
    expect(checkPayoutPsbt(handPsbt(ok, okOuts), pending, ok, plan2, { network: "mainnet" }).inputs).toHaveLength(64);
  });

  it("refuses paying a withdrawal that is not Pending, paying one twice, and bad plans", () => {
    const notPending = { ...pending, withdrawals: pending.withdrawals.filter((w) => w.id !== 7) };
    expect(refusal(() => checkPayoutPsbt(handPsbt(utxos, good), notPending, utxos, plan2, opts))).toMatch(/withdrawal 7 is not Pending on-chain/);
    const twice = [good[0]!, good[0]!, { script: CHANGE, amount: good[2]!.amount + 50_000n }];
    const p = { payouts: [{ id: 4, vout: 0 }, { id: 4, vout: 1 }] };
    expect(refusal(() => checkPayoutPsbt(handPsbt(utxos, twice), pending, utxos, p, opts))).toMatch(/withdrawal 4 is paid twice/);
    expect(refusal(() => checkPayoutPsbt(handPsbt(utxos, good), pending, utxos, { payouts: [{ id: 7, vout: 1 }, { id: 4, vout: 0 }] }, opts))).toMatch(/strictly increasing/);
    expect(refusal(() => checkPayoutPsbt(handPsbt(utxos, good), pending, utxos, { payouts: [] }, opts))).toMatch(/plan pays no withdrawal/);
  });

  it("refuses a withdrawal output left out of the plan (it would be an unaccounted payment)", () => {
    expect(refusal(() => checkPayoutPsbt(handPsbt(utxos, good), pending, utxos, { payouts: [{ id: 4, vout: 0 }] }, opts))).toMatch(/output 1 pays .* neither a planned withdrawal/);
  });

  it("refuses garbage", () => {
    expect(refusal(() => checkPayoutPsbt(Uint8Array.of(1, 2, 3), pending, utxos, plan2, opts))).toMatch(/PSBT does not parse/);
  });
});

describe("custody CLI", () => {
  it("build then check round-trips through files; check exits 1 on refusal", async () => {
    const dir = mkdtempSync(join(tmpdir(), "custody-"));
    const j = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x));
    writeFileSync(join(dir, "pending.json"), j(pending));
    writeFileSync(join(dir, "utxos.json"), j({ utxos }));
    const lines: string[] = [];
    const o = (s: string) => lines.push(s);
    const args = ["--pending", join(dir, "pending.json"), "--utxos", join(dir, "utxos.json")];
    expect(await run(["build", ...args, "--change", CHANGE, "--fee-rate", "3", "--out", join(dir, "payout")], o)).toBe(0);
    expect(await run(["check", ...args, "--psbt", join(dir, "payout.psbt"), "--plan", join(dir, "payout.plan.json")], o)).toBe(0);
    writeFileSync(join(dir, "bad.plan.json"), j({ payouts: [{ id: 4, vout: 0 }] }));
    lines.length = 0;
    expect(await run(["check", ...args, "--psbt", join(dir, "payout.psbt"), "--plan", join(dir, "bad.plan.json")], o)).toBe(1);
    expect(lines.join("\n")).toMatch(/^REFUSED:/);
  });
});
