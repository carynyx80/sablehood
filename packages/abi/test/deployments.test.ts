import { describe, expect, it } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadDeployments, DeploymentsError } from "../src/node";
import { addressOf, firstDeployBlock, parseDeployments } from "../src/deployments";

const sample = {
  chainId: 31337,
  commit: "3a28f70aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  compiler: { version: "0.8.26", optimizer: true, runs: 10000, viaIR: false, evmVersion: "cancun" },
  contracts: {
    SableBridge: { address: "0x5FbDB2315678afecb367f032d93F642f64180aa3", deployTx: `0x${"ab".repeat(32)}`, block: 12 },
    DepositRegistry: { address: "0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512", deployTx: `0x${"cd".repeat(32)}`, block: 10 },
  },
};

describe("deployments loader", () => {
  it("returns null when no file exists for the chain", () => {
    const dir = mkdtempSync(join(tmpdir(), "dep-"));
    expect(loadDeployments(4663, { dir })).toBeNull();
  });

  it("returns null when DEPLOYMENTS_JSON points at a missing path", () => {
    expect(loadDeployments(4663, { json: "/nonexistent/4663.json" })).toBeNull();
  });

  it("loads <chainId>.json from a directory", () => {
    const dir = mkdtempSync(join(tmpdir(), "dep-"));
    writeFileSync(join(dir, "31337.json"), JSON.stringify(sample));
    const d = loadDeployments(31337, { dir });
    expect(addressOf(d, "SableBridge")).toBe(sample.contracts.SableBridge.address);
    expect(addressOf(d, "SablePerps")).toBeNull();
    expect(firstDeployBlock(d)).toBe(10);
  });

  it("accepts inline JSON", () => {
    const d = loadDeployments(31337, { json: JSON.stringify(sample) });
    expect(d?.commit).toBe(sample.commit);
  });

  it("throws on a malformed file instead of ignoring it", () => {
    const bad = { ...sample, contracts: { SableBridge: { address: "0x1234", deployTx: "0x", block: -1 } } };
    expect(() => loadDeployments(31337, { json: JSON.stringify(bad) })).toThrow(DeploymentsError);
    expect(() => loadDeployments(31337, { json: "{not json" })).toThrow(DeploymentsError);
  });

  it("throws on a chain id mismatch", () => {
    expect(() => parseDeployments(sample, 4663)).toThrow(/chain 31337/);
  });
});
