import { describe, expect, it } from "vitest";
import { keccak256, type Address, type Hex } from "viem";
import { resolveContracts, storageScope } from "@/lib/vault/contracts";
import { isNative, knownToken, readTokenMeta } from "@/lib/vault/tokens";
import { percent } from "@/lib/vault/treeBuilder";
import { readVerifierInfo, sameAddress } from "@/lib/vault/verifierInfo";
import type { Deployment } from "@/lib/deployments";

const dep: Deployment = {
  chainId: 46630,
  contracts: {
    SableVault: { name: "SableVault", address: "0x00000000000000000000000000000000000000c1" },
    WotsVerifier: { name: "WotsVerifier", address: "0x00000000000000000000000000000000000000aa" },
  },
};

describe("contracts", () => {
  it("resolves present names and lists the missing ones", () => {
    const r = resolveContracts(dep, ["SableVault", "WotsVerifier", "SableKeys"] as const);
    expect(r.addresses.SableVault).toBe("0x00000000000000000000000000000000000000c1");
    expect(r.missing).toEqual(["SableKeys"]);
    expect(resolveContracts(null, ["SableVault"]).missing).toEqual(["SableVault"]);
  });
  it("scopes storage by chain, vault and account, lowercase", () => {
    expect(storageScope(46630, "0x00000000000000000000000000000000000000C1" as Address, "0xABCDEF0000000000000000000000000000000001" as Address)).toBe(
      "46630:0x00000000000000000000000000000000000000c1:0xabcdef0000000000000000000000000000000001",
    );
  });
});

describe("tokens", () => {
  it("native is address(0)", () => {
    expect(isNative("0x0000000000000000000000000000000000000000")).toBe(true);
    expect(isNative("0x0000000000000000000000000000000000000001")).toBe(false);
  });
  it("only verified config entries are known (V2)", () => {
    // The mainnet WETH entry in config is unverified, so it must not be treated as known.
    expect(knownToken(4663, "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73")).toBeNull();
  });
  it("reads symbol and decimals from the token", async () => {
    const client = { readContract: async ({ functionName }: { functionName: string }) => (functionName === "symbol" ? "TKN" : 6) };
    expect(await readTokenMeta(client as never, 46630, "0x00000000000000000000000000000000000000dd", "ETH")).toMatchObject({ symbol: "TKN", decimals: 6, config: null });
    expect(await readTokenMeta(client as never, 46630, "0x0000000000000000000000000000000000000000", "ETH")).toMatchObject({ symbol: "ETH", decimals: 18 });
    const noSymbol = { readContract: async ({ functionName }: { functionName: string }) => (functionName === "symbol" ? Promise.reject(new Error("x")) : 18) };
    expect((await readTokenMeta(noSymbol as never, 46630, "0x00000000000000000000000000000000000000dd", "ETH")).symbol).toBe("0x0000…00dd");
  });
});

describe("tree builder progress", () => {
  it("whole percent, clamped", () => {
    expect(percent(0, 100)).toBe(0);
    expect(percent(999, 1000)).toBe(99);
    expect(percent(5, 4)).toBe(100);
    expect(percent(1, 0)).toBe(0);
  });
});

describe("verifier info", () => {
  it("reads the vault's verifier, the router's schemes and code hashes", async () => {
    const client = {
      readContract: async ({ functionName, args }: { functionName: string; args?: readonly unknown[] }) => {
        if (functionName === "verifier") return "0x00000000000000000000000000000000000000aa";
        if (functionName === "verifiers") return args![0] === 2 ? "0x00000000000000000000000000000000000000aa" : "0x00000000000000000000000000000000000000bb";
        if (functionName === "admin") return "0x00000000000000000000000000000000000000cc";
        return "0x0000000000000000000000000000000000000000";
      },
      getCode: async ({ address }: { address: Address }) => (address.endsWith("aa") ? ("0x6001" as Hex) : undefined),
    };
    const v = await readVerifierInfo(
      client as never,
      { vault: "0x00000000000000000000000000000000000000c1", router: "0x00000000000000000000000000000000000000d1", contracts: { WotsVerifier: "0x00000000000000000000000000000000000000aa", Missing: "0x00000000000000000000000000000000000000ee" } },
      3n,
    );
    expect(sameAddress(v.vaultVerifier, v.routerWots)).toBe(true);
    expect(v.routerEcdsa).toBe("0x00000000000000000000000000000000000000bb");
    expect(v.codeHashes.WotsVerifier).toBe(keccak256("0x6001"));
    expect(v.codeHashes.WotsVerifier).toMatch(/^0x[0-9a-f]{64}$/);
    expect(v.codeHashes.Missing).toBeNull();
    const none = await readVerifierInfo(client as never, { contracts: {} }, 3n);
    expect(none.vaultVerifier).toBeNull();
    expect(none.routerWots).toBeNull();
    expect(sameAddress(null, null)).toBe(false);
  });
});
