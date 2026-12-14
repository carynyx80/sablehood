import { describe, expect, it } from "vitest";
import { IndexerEnv } from "../src/env";
import { EnvError, parseEnv } from "../src/kit/env";
import { createLogger, scrub } from "../src/kit/log";

const ok = { DATABASE_URL: "postgres://u:p@localhost:5432/db", CHAIN_ID: "46630", RPC_ARCHIVE_URL: "https://rpc.example" };

describe("indexer env", () => {
  it("accepts the minimum and applies defaults", () => {
    const e = parseEnv("indexer", IndexerEnv, ok);
    expect(e).toMatchObject({ CHAIN_ID: 46630, PORT: 8080, INDEXER_BATCH_SIZE: 2000 });
    expect(e.START_BLOCK).toBeUndefined();
  });

  it("names every missing or bad variable and never echoes values", () => {
    try {
      parseEnv("indexer", IndexerEnv, { DATABASE_URL: "mysql://secret-host", CHAIN_ID: "abc", RPC_FALLBACK_URL: "" });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(EnvError);
      const msg = (e as Error).message;
      expect(msg).toMatch(/DATABASE_URL: must be a postgres/);
      expect(msg).toMatch(/CHAIN_ID/);
      expect(msg).toMatch(/RPC_ARCHIVE_URL: is required/);
      expect(msg).not.toMatch(/secret-host/);
    }
  });
});

describe("log scrubbing", () => {
  it("redacts address-like fields at any depth", () => {
    const lines: string[] = [];
    const log = createLogger("t", { sink: (l) => lines.push(l) });
    log.info("x", { account: "0xabc", nested: { to: "bc1q...", txHash: "0x1" }, amount: 5n });
    const rec = JSON.parse(lines[0]!);
    expect(rec).toMatchObject({ account: "[redacted]", nested: { to: "[redacted]", txHash: "0x1" }, amount: "5" });
    expect(scrub({ ip: "1.2.3.4" })).toEqual({ ip: "[redacted]" });
  });
});
