// Local nonce manager for one hot EOA. Initialised from the chain's pending count; every send takes the
// next nonce; any send error that could mean the local view is wrong triggers a resync from the chain.
export class NonceManager {
  private next: number | null = null;
  private lock: Promise<void> = Promise.resolve();

  constructor(private readonly fetchPending: () => Promise<number>) {}

  /**
   * Run `fn` with the next nonce, serialised with other sends. If `fn` throws, the nonce is not consumed
   * and the manager resyncs before the next send.
   */
  async withNonce<T>(fn: (nonce: number) => Promise<T>): Promise<T> {
    const prev = this.lock;
    let release!: () => void;
    this.lock = new Promise((r) => (release = r));
    await prev;
    try {
      if (this.next === null) this.next = await this.fetchPending();
      const nonce = this.next;
      try {
        const out = await fn(nonce);
        this.next = nonce + 1;
        return out;
      } catch (e) {
        this.next = null; // resync next time (nonce too low / already known / RPC unsure)
        throw e;
      }
    } finally {
      release();
    }
  }

  /** Force a resync (e.g. after detecting a gap). */
  reset(): void {
    this.next = null;
  }

  peek(): number | null {
    return this.next;
  }
}
