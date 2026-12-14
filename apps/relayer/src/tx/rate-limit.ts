// Token buckets: a global bucket plus optional per-key buckets (e.g. per account for cancel relays).
export class TokenBucket {
  private level: number;
  private updated: number;
  constructor(
    readonly capacity: number,
    readonly refillPerSec: number,
    private readonly now: () => number = Date.now,
  ) {
    this.level = capacity;
    this.updated = now();
  }

  private refill() {
    const t = this.now();
    this.level = Math.min(this.capacity, this.level + ((t - this.updated) / 1000) * this.refillPerSec);
    this.updated = t;
  }

  /** Take `n` tokens if available. */
  take(n = 1): boolean {
    this.refill();
    if (this.level + 1e-9 < n) return false;
    this.level -= n;
    return true;
  }

  available(): number {
    this.refill();
    return Math.floor(this.level + 1e-9);
  }

  /** Milliseconds until `n` tokens are available (0 if now). */
  waitMs(n = 1): number {
    this.refill();
    return this.level >= n ? 0 : Math.ceil(((n - this.level) / this.refillPerSec) * 1000);
  }
}

export class KeyedRateLimiter {
  private readonly buckets = new Map<string, TokenBucket>();
  constructor(
    private readonly capacity: number,
    private readonly refillPerSec: number,
    private readonly now: () => number = Date.now,
    private readonly maxKeys = 50_000,
  ) {}

  take(key: string, n = 1): boolean {
    let b = this.buckets.get(key);
    if (!b) {
      if (this.buckets.size >= this.maxKeys) this.buckets.clear();
      b = new TokenBucket(this.capacity, this.refillPerSec, this.now);
      this.buckets.set(key, b);
    }
    return b.take(n);
  }
}

/** Bucket allowing `perMinute` calls per minute with a burst of the same size. */
export const perMinute = (perMinute: number, now?: () => number) => new TokenBucket(perMinute, perMinute / 60, now);
