import { describe, expect, it } from "vitest";
import { TxSender, gweiToWei } from "../src/tx/sender";
import { NonceManager } from "../src/tx/nonce";
import { KeyedRateLimiter, TokenBucket } from "../src/tx/rate-limit";
import { createLogger } from "@sablehold/indexer/kit";
import { FakeTxChain } from "./fake-tx-chain";

const log = createLogger("test", { sink: () => undefined });
const req = { to: "0x00000000000000000000000000000000000000aa" as const, data: "0x1234" as const, label: "op" };

function mk(over: Partial<ConstructorParameters<typeof TxSender>[0]> = {}) {
  let t = 1_000_000;
  const chain = new FakeTxChain();
  const clock = { now: () => t, advance: (ms: number) => (t += ms) };
  const sender = new TxSender({ chain, maxFeeGwei: 5, minBalanceWei: 10n ** 16n, ratePerMinute: 60, log, now: clock.now, bumpAfterMs: 60_000, ...over });
  return { chain, sender, clock };
}

describe("rate limiting", () => {
  it("token bucket allows a burst then refills linearly", () => {
    let t = 0;
    const b = new TokenBucket(3, 1, () => t);
    expect([b.take(), b.take(), b.take(), b.take()]).toEqual([true, true, true, false]);
    expect(b.waitMs()).toBe(1000);
    t += 1000;
    expect(b.take()).toBe(true);
    expect(b.take()).toBe(false);
    t += 10_000;
    expect(b.available()).toBe(3); // capped at capacity
  });

  it("keyed limiter isolates keys", () => {
    let t = 0;
    const k = new KeyedRateLimiter(1, 1 / 3600, () => t);
    expect(k.take("a")).toBe(true);
    expect(k.take("a")).toBe(false);
    expect(k.take("b")).toBe(true);
    t += 3_600_000;
    expect(k.take("a")).toBe(true);
  });

  it("sender refuses beyond the global rate and per-key rate", async () => {
    const { sender } = mk({ ratePerMinute: 2, perKey: { capacity: 1, perSec: 1 / 3600 } });
    expect((await sender.submit(req, { rateKey: "alice" })).status).toBe("sent");
    expect((await sender.submit(req, { rateKey: "alice" })).status).toBe("rate-limited");
    expect((await sender.submit(req, { rateKey: "bob" })).status).toBe("sent");
    expect((await sender.submit(req, { rateKey: "carol" })).status).toBe("rate-limited"); // global 2/min used
  });
});

describe("fee cap", () => {
  it("uses the node's quote when under the cap", async () => {
    const { chain, sender } = mk();
    await sender.submit(req);
    expect(chain.sent[0]!.maxFeePerGas).toBe(2_000_000_000n);
  });

  it("clips to the cap when the base fee still fits", async () => {
    const { chain, sender } = mk();
    chain.feeQuote = { maxFeePerGas: gweiToWei(8), maxPriorityFeePerGas: gweiToWei(0.1) }; // base ≈ 3.95 gwei
    const r = await sender.submit(req);
    expect(r.status).toBe("sent");
    expect(chain.sent[0]!.maxFeePerGas).toBe(gweiToWei(5));
  });

  it("refuses when the network needs more than the cap", async () => {
    const { chain, sender } = mk();
    chain.feeQuote = { maxFeePerGas: gweiToWei(20), maxPriorityFeePerGas: gweiToWei(1) };
    const r = await sender.submit(req);
    expect(r).toMatchObject({ status: "fee-cap", cap: gweiToWei(5) });
    expect(chain.sent).toHaveLength(0);
  });

  it("fee bumps never exceed the cap and stop at it", async () => {
    const { chain, sender, clock } = mk({ bumpPercent: 50 });
    chain.feeQuote = { maxFeePerGas: gweiToWei(3), maxPriorityFeePerGas: gweiToWei(1) };
    await sender.submit(req);
    clock.advance(61_000);
    const b1 = await sender.poll();
    expect(b1.bumped).toHaveLength(1);
    expect(chain.sent[1]!.maxFeePerGas).toBe(gweiToWei(4.5));
    expect(chain.sent[1]!.nonce).toBe(chain.sent[0]!.nonce); // same nonce replacement
    clock.advance(61_000);
    await sender.poll();
    expect(chain.sent[2]!.maxFeePerGas).toBe(gweiToWei(5)); // clipped
    clock.advance(61_000);
    const b3 = await sender.poll();
    expect(b3.stuckAtCap).toEqual([5]);
    expect(chain.sent).toHaveLength(3);
  });
});

describe("safety checks before sending", () => {
  it("never sends when simulation fails", async () => {
    const { chain, sender } = mk();
    chain.sim = { ok: false, reason: "AlreadyProven(1)" };
    expect(await sender.submit(req)).toEqual({ status: "simulation-failed", reason: "AlreadyProven(1)" });
    expect(chain.sent).toHaveLength(0);
  });

  it("never sends below the minimum balance and reports it", async () => {
    const { chain, sender } = mk();
    chain.bal = 10n ** 15n;
    expect((await sender.submit(req)).status).toBe("low-balance");
    expect(sender.status()).toMatchObject({ lowBalance: true, balanceWei: "1000000000000000" });
    expect(chain.sent).toHaveLength(0);
  });
});

describe("nonce manager", () => {
  it("hands out sequential nonces and resyncs after a failed send", async () => {
    const { chain, sender } = mk();
    await sender.submit(req);
    await sender.submit(req);
    expect(chain.sent.map((s) => s.nonce)).toEqual([5, 6]);
    chain.failNextSend = new Error("nonce too low");
    chain.nonce = 9; // someone else used the key meanwhile
    expect((await sender.submit(req)).status).toBe("send-failed");
    await sender.submit(req);
    expect(chain.sent.at(-1)!.nonce).toBe(9);
  });

  it("serialises concurrent sends", async () => {
    let n = 0;
    const m = new NonceManager(async () => 0);
    const got = await Promise.all([1, 2, 3, 4].map(() => m.withNonce(async (x) => { await new Promise((r) => setTimeout(r, 5 - n++)); return x; })));
    expect(got.sort()).toEqual([0, 1, 2, 3]);
  });

  it("forgets mined transactions", async () => {
    const { chain, sender, clock } = mk();
    const r = await sender.submit(req);
    if (r.status !== "sent") throw new Error("not sent");
    chain.mined.add(r.hash);
    clock.advance(1000);
    const p = await sender.poll();
    expect(p.mined).toEqual([r.hash]);
    expect(sender.pendingCount).toBe(0);
    expect(sender.status().lastMinedLatencyMs).toBe(1000);
  });
});
