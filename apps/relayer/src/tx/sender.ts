// Transaction sender for the hot EOAs (relayer, keepers, watcher operator, reserves attester).
// Rules (Q11.3 / 7.5): simulate first; global (and optional per-key) rate limit; never pay above the fee
// cap; refuse to send below the minimum balance; one nonce manager per key; resubmit stuck transactions
// with the same nonce and a fee bump (never above the cap).
import type { Address, Hash, Hex } from "viem";
import type { Logger } from "@sablehood/indexer/kit";
import { errorMessage } from "@sablehood/indexer/kit";
import { NonceManager } from "./nonce";
import { KeyedRateLimiter, TokenBucket } from "./rate-limit";

export interface TxRequest {
  to: Address;
  data: Hex;
  value?: bigint;
  /** short operation name for logs/status, e.g. "submitHeaders" */
  label: string;
}

export interface FeeQuote {
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
}

export type Simulation = { ok: true; gas: bigint } | { ok: false; reason: string };

/** What the sender needs from the chain (viem implementation in viem-chain.ts; fakes in tests). */
export interface TxChain {
  readonly address: Address;
  pendingNonce(): Promise<number>;
  balance(): Promise<bigint>;
  fees(): Promise<FeeQuote>;
  simulate(req: TxRequest): Promise<Simulation>;
  send(req: TxRequest & FeeQuote & { nonce: number; gas: bigint }): Promise<Hash>;
  receipt(hash: Hash): Promise<{ status: "success" | "reverted"; blockNumber: bigint } | null>;
}

export type SubmitResult =
  | { status: "sent"; hash: Hash; nonce: number }
  | { status: "rate-limited"; retryInMs: number }
  | { status: "low-balance"; balance: bigint; min: bigint }
  | { status: "simulation-failed"; reason: string }
  | { status: "fee-cap"; required: bigint; cap: bigint }
  | { status: "send-failed"; reason: string };

export interface SenderOptions {
  chain: TxChain;
  /** hard cap on maxFeePerGas, gwei */
  maxFeeGwei: number;
  /** refuse to send while the balance is below this (wei) */
  minBalanceWei: bigint;
  /** global sends per minute */
  ratePerMinute: number;
  /** optional per-key limit (e.g. per account) */
  perKey?: { capacity: number; perSec: number };
  /** resubmit a transaction not mined after this long */
  bumpAfterMs?: number;
  /** fee bump per resubmission, percent (>= 10, the replacement minimum most nodes enforce) */
  bumpPercent?: number;
  /** gas limit = simulated gas * (100 + gasMarginPercent) / 100 */
  gasMarginPercent?: number;
  log: Logger;
  now?: () => number;
}

interface Pending {
  nonce: number;
  req: TxRequest;
  gas: bigint;
  fees: FeeQuote;
  hashes: Hash[];
  sentAt: number;
  bumps: number;
}

export const gweiToWei = (g: number): bigint => BigInt(Math.round(g * 1e9));

export class TxSender {
  readonly cap: bigint;
  private readonly nonces: NonceManager;
  private readonly bucket: TokenBucket;
  private readonly keyed: KeyedRateLimiter | null;
  private readonly pending = new Map<number, Pending>();
  private readonly now: () => number;
  stats = {
    sent: 0,
    mined: 0,
    reverted: 0,
    bumped: 0,
    refused: { "rate-limited": 0, "low-balance": 0, "simulation-failed": 0, "fee-cap": 0, "send-failed": 0 } as Record<string, number>,
    lastSentAt: null as string | null,
    lastMinedLatencyMs: null as number | null,
    lastError: null as string | null,
    balanceWei: null as string | null,
    lowBalance: false,
  };

  constructor(private readonly o: SenderOptions) {
    this.now = o.now ?? Date.now;
    this.cap = gweiToWei(o.maxFeeGwei);
    this.nonces = new NonceManager(() => o.chain.pendingNonce());
    this.bucket = new TokenBucket(Math.max(1, o.ratePerMinute), o.ratePerMinute / 60, this.now);
    this.keyed = o.perKey ? new KeyedRateLimiter(o.perKey.capacity, o.perKey.perSec, this.now) : null;
  }

  get address(): Address {
    return this.o.chain.address;
  }

  get pendingCount(): number {
    return this.pending.size;
  }

  /** Fees to use now: the node's suggestion, refused if it exceeds the cap. */
  async quote(): Promise<{ ok: true; fees: FeeQuote } | { ok: false; required: bigint }> {
    const f = await this.o.chain.fees();
    if (f.maxFeePerGas > this.cap) {
      // The suggestion includes headroom (≈ 2x base fee). Use the cap if it still covers the priority fee
      // plus the current base fee estimate (half the suggestion); otherwise refuse.
      const baseEstimate = (f.maxFeePerGas - f.maxPriorityFeePerGas) / 2n;
      if (baseEstimate + f.maxPriorityFeePerGas > this.cap) return { ok: false, required: baseEstimate + f.maxPriorityFeePerGas };
      return { ok: true, fees: { maxFeePerGas: this.cap, maxPriorityFeePerGas: f.maxPriorityFeePerGas } };
    }
    return { ok: true, fees: f };
  }

  async checkBalance(): Promise<bigint> {
    const bal = await this.o.chain.balance();
    this.stats.balanceWei = bal.toString();
    this.stats.lowBalance = bal < this.o.minBalanceWei;
    return bal;
  }

  private refuse<T extends SubmitResult>(r: T): T {
    this.stats.refused[r.status] = (this.stats.refused[r.status] ?? 0) + 1;
    return r;
  }

  /** Simulate, rate-limit, cap fees and send. Never throws for expected refusals. */
  async submit(req: TxRequest, opts: { rateKey?: string } = {}): Promise<SubmitResult> {
    const log = this.o.log.child({ op: req.label });
    if (opts.rateKey && this.keyed && !this.keyed.take(opts.rateKey)) {
      return this.refuse({ status: "rate-limited", retryInMs: Math.ceil(1000 / (this.o.perKey?.perSec ?? 1)) });
    }
    if (!this.bucket.take()) return this.refuse({ status: "rate-limited", retryInMs: this.bucket.waitMs() });

    const bal = await this.checkBalance();
    if (bal < this.o.minBalanceWei) {
      log.warn("balance below minimum: not sending", { balanceWei: bal, minWei: this.o.minBalanceWei });
      return this.refuse({ status: "low-balance", balance: bal, min: this.o.minBalanceWei });
    }

    const sim = await this.o.chain.simulate(req);
    if (!sim.ok) {
      log.info("simulation failed: not sending", { reason: sim.reason });
      return this.refuse({ status: "simulation-failed", reason: sim.reason });
    }

    const q = await this.quote();
    if (!q.ok) {
      log.warn("fee above cap: not sending", { requiredWei: q.required, capWei: this.cap });
      return this.refuse({ status: "fee-cap", required: q.required, cap: this.cap });
    }
    const gas = (sim.gas * BigInt(100 + (this.o.gasMarginPercent ?? 20))) / 100n;
    try {
      const { hash, nonce } = await this.nonces.withNonce(async (nonce) => {
        const hash = await this.o.chain.send({ ...req, ...q.fees, nonce, gas });
        return { hash, nonce };
      });
      this.pending.set(nonce, { nonce, req, gas, fees: q.fees, hashes: [hash], sentAt: this.now(), bumps: 0 });
      this.stats.sent++;
      this.stats.lastSentAt = new Date(this.now()).toISOString();
      log.info("sent", { hash, nonce, signer: this.address });
      return { status: "sent", hash, nonce };
    } catch (e) {
      this.stats.lastError = errorMessage(e);
      log.warn("send failed", { err: e });
      return this.refuse({ status: "send-failed", reason: errorMessage(e) });
    }
  }

  /**
   * Check pending transactions: record mined ones, resubmit stuck ones with bumped fees (same nonce,
   * same calldata). Returns what happened, for tests and status.
   */
  async poll(): Promise<{ mined: Hash[]; bumped: Hash[]; stuckAtCap: number[] }> {
    const mined: Hash[] = [];
    const bumped: Hash[] = [];
    const stuckAtCap: number[] = [];
    for (const p of [...this.pending.values()].sort((a, b) => a.nonce - b.nonce)) {
      let done = false;
      for (const h of p.hashes) {
        const r = await this.o.chain.receipt(h);
        if (r) {
          done = true;
          mined.push(h);
          this.stats.mined++;
          if (r.status === "reverted") this.stats.reverted++;
          this.stats.lastMinedLatencyMs = this.now() - p.sentAt;
          this.o.log.info("mined", { op: p.req.label, hash: h, nonce: p.nonce, status: r.status });
          break;
        }
      }
      if (done) {
        this.pending.delete(p.nonce);
        continue;
      }
      if (this.now() - p.sentAt < (this.o.bumpAfterMs ?? 60_000)) continue;
      const pct = BigInt(Math.max(10, this.o.bumpPercent ?? 15));
      const bump = (x: bigint) => (x * (100n + pct) + 99n) / 100n;
      let maxFee = bump(p.fees.maxFeePerGas);
      let prio = bump(p.fees.maxPriorityFeePerGas);
      if (maxFee > this.cap) {
        // a replacement must raise both fees by >= 10%; at the cap that is impossible, so wait
        if (p.fees.maxFeePerGas >= this.cap || (this.cap * 100n) / p.fees.maxFeePerGas < 110n) {
          stuckAtCap.push(p.nonce);
          this.o.log.warn("pending tx at fee cap: waiting", { op: p.req.label, nonce: p.nonce });
          p.sentAt = this.now();
          continue;
        }
        maxFee = this.cap;
        if (prio > maxFee) prio = maxFee;
      }
      try {
        const h = await this.o.chain.send({ ...p.req, nonce: p.nonce, gas: p.gas, maxFeePerGas: maxFee, maxPriorityFeePerGas: prio });
        p.hashes.push(h);
        p.fees = { maxFeePerGas: maxFee, maxPriorityFeePerGas: prio };
        p.sentAt = this.now();
        p.bumps++;
        this.stats.bumped++;
        bumped.push(h);
        this.o.log.info("resubmitted with fee bump", { op: p.req.label, nonce: p.nonce, hash: h, bumps: p.bumps });
      } catch (e) {
        const msg = errorMessage(e);
        // "nonce too low": one of the earlier hashes was mined; the next poll finds its receipt
        this.o.log.warn("fee bump failed", { op: p.req.label, nonce: p.nonce, err: msg });
        if (/nonce too low|already known/i.test(msg)) p.sentAt = this.now();
      }
    }
    return { mined, bumped, stuckAtCap };
  }

  status() {
    return { signer: this.address, pending: this.pending.size, maxFeeGwei: this.o.maxFeeGwei, ...this.stats };
  }
}
