import { describe, expect, it } from "vitest";
import { decodeFunctionData, encodeFunctionData, getAddress } from "viem";
import { SablePerpsAbi } from "@sablehood/abi";
import { CANCEL_EXIT_ABI, relayCancel } from "../src/cancel";
import { TxSender } from "../src/tx/sender";
import { createLogger } from "@sablehood/indexer/kit";
import { RelayerEnv } from "../src/env";
import { parseEnv } from "@sablehood/indexer/kit";
import { FakeTxChain } from "./fake-tx-chain";

const VAULT = "0x00000000000000000000000000000000000000f1" as const;
const good = { target: "vault", account: "0x000000000000000000000000000000000000a11c", nonce: 3, leaf: 7, sig: `0x${"ab".repeat(2500)}` };
const mk = () => {
  const chain = new FakeTxChain();
  const sender = new TxSender({ chain, maxFeeGwei: 5, minBalanceWei: 0n, ratePerMinute: 100, perKey: { capacity: 2, perSec: 1 / 3600 }, log: createLogger("t", { sink: () => undefined }) });
  return { chain, sender };
};

describe("cancelExit intake", () => {
  it("validates shape: sig length, leaf range, address", async () => {
    const { sender } = mk();
    for (const bad of [{ ...good, sig: "0x00" }, { ...good, leaf: 1024 }, { ...good, account: "0x123" }, { ...good, target: "pool" }]) {
      expect((await relayCancel(bad, { vault: VAULT, margin: null }, sender)).status).toBe(400);
    }
  });

  it("returns 503 not-deployed when the target contract is absent", async () => {
    const { sender } = mk();
    expect(await relayCancel({ ...good, target: "margin" }, { vault: VAULT, margin: null }, sender)).toEqual({ status: 503, body: { error: "not-deployed" } });
  });

  it("simulates first and relays only a valid signature", async () => {
    const { chain, sender } = mk();
    chain.sim = { ok: false, reason: "BadSignature()" };
    expect(await relayCancel(good, { vault: VAULT, margin: null }, sender)).toEqual({ status: 422, body: { error: "simulation-failed", reason: "BadSignature()" } });
    chain.sim = { ok: true, gas: 300_000n };
    const r = await relayCancel(good, { vault: VAULT, margin: null }, sender);
    expect(r.status).toBe(202);
    const call = decodeFunctionData({ abi: CANCEL_EXIT_ABI, data: chain.sent[0]!.data });
    expect(call.args.map((x) => (typeof x === "string" ? x.toLowerCase() : x))).toEqual([good.account, 3n, 7, good.sig]);
    expect(chain.sent[0]!.to).toBe(VAULT);
  });

  it("encodes the same PqGuard cancelExit call for the vault and the perps margin account", () => {
    const args = [getAddress(good.account), 3n, 7, good.sig as `0x${string}`] as const;
    expect(encodeFunctionData({ abi: CANCEL_EXIT_ABI, functionName: "cancelExit", args })).toBe(encodeFunctionData({ abi: SablePerpsAbi, functionName: "cancelExit", args }));
  });

  it("rate-limits per account", async () => {
    const { sender } = mk();
    const t = { vault: VAULT, margin: null };
    expect((await relayCancel(good, t, sender)).status).toBe(202);
    expect((await relayCancel(good, t, sender)).status).toBe(202);
    expect((await relayCancel(good, t, sender)).status).toBe(429);
    expect((await relayCancel({ ...good, account: "0x000000000000000000000000000000000000b0b0" }, t, sender)).status).toBe(202);
  });
});

describe("relayer env", () => {
  const base = { CHAIN_ID: "46630", RPC_ARCHIVE_URL: "https://rpc.example", RELAYER_PRIVATE_KEY: `0x${"11".repeat(32)}`, RELAY_MAX_FEE_GWEI: "2.5", RELAY_MIN_BALANCE_WEI: "1000000000000000" };
  it("parses and defaults", () => {
    const e = parseEnv("relayer", RelayerEnv, base);
    expect(e).toMatchObject({ RELAY_MAX_FEE_GWEI: 2.5, RELAY_MIN_BALANCE_WEI: 10n ** 15n, RELAY_RATE_PER_MIN: 30 });
    expect(e.DATABASE_URL).toBeUndefined();
  });
  it("rejects a malformed key without printing it", () => {
    expect(() => parseEnv("relayer", RelayerEnv, { ...base, RELAYER_PRIVATE_KEY: "deadbeef" })).toThrow(/RELAYER_PRIVATE_KEY: must be a 0x-prefixed/);
    try { parseEnv("relayer", RelayerEnv, { ...base, RELAYER_PRIVATE_KEY: "deadbeef" }); } catch (e) { expect((e as Error).message).not.toMatch(/deadbeef/); }
  });
  it("rejects a non-numeric fee cap", () => {
    expect(() => parseEnv("relayer", RelayerEnv, { ...base, RELAY_MAX_FEE_GWEI: "lots" })).toThrow(/RELAY_MAX_FEE_GWEI/);
  });
});
