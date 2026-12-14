// Test-only TxChain fake.
import type { Hash } from "viem";
import type { FeeQuote, Simulation, TxChain, TxRequest } from "../src/tx/sender";

export class FakeTxChain implements TxChain {
  address = "0x00000000000000000000000000000000000000ee" as const;
  nonce = 5;
  bal = 10n ** 18n;
  feeQuote: FeeQuote = { maxFeePerGas: 2_000_000_000n, maxPriorityFeePerGas: 100_000_000n };
  sim: Simulation = { ok: true, gas: 100_000n };
  sent: (TxRequest & FeeQuote & { nonce: number; gas: bigint; hash: Hash })[] = [];
  mined = new Set<Hash>();
  failNextSend: Error | null = null;

  async pendingNonce() { return this.nonce; }
  async balance() { return this.bal; }
  async fees() { return this.feeQuote; }
  async simulate() { return this.sim; }
  async send(req: TxRequest & FeeQuote & { nonce: number; gas: bigint }) {
    if (this.failNextSend) { const e = this.failNextSend; this.failNextSend = null; throw e; }
    const hash = `0x${(this.sent.length + 1).toString(16).padStart(64, "0")}` as Hash;
    this.sent.push({ ...req, hash });
    return hash;
  }
  async receipt(hash: Hash) {
    return this.mined.has(hash) ? { status: "success" as const, blockNumber: 1n } : null;
  }
}
