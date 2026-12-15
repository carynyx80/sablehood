import { describe, expect, it } from "vitest";
import { parseEnv } from "@sablehood/indexer/kit";
import { KeepersEnv } from "../src/env";

const base = { CHAIN_ID: "46630", RPC_ARCHIVE_URL: "https://rpc.example", KEEPER_PRIVATE_KEY: "0x" + "22".repeat(32), KEEPER_MAX_FEE_GWEI: "0.5" };
describe("keepers env", () => {
  it("parses with defaults", () => {
    const e = parseEnv("keepers", KeepersEnv, base);
    expect([e.KEEPER_MAX_FEE_GWEI, e.KEEPER_FUNDING_INTERVAL_SEC, e.KEEPER_POLL_MS, e.KEEPER_MIN_BALANCE_WEI, e.DATABASE_URL]).toEqual([0.5, 3600, 2000, 0n, undefined]);
  });
  it("names missing and invalid variables without echoing secrets", () => {
    let msg = "";
    try {
      parseEnv("keepers", KeepersEnv, { ...base, KEEPER_PRIVATE_KEY: "0xdeadbeef", KEEPER_MAX_FEE_GWEI: undefined });
    } catch (e) {
      msg = (e as Error).message;
    }
    expect(msg).toMatch(/KEEPER_MAX_FEE_GWEI: is required but not set/);
    expect(msg).toMatch(/KEEPER_PRIVATE_KEY/);
    expect(msg).not.toMatch(/deadbeef/);
  });
});
