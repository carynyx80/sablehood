import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

const { gateForPath, gateOpen, requireGate, routeEnabled, routeServed } = await import("@/lib/stage");
const { navItems, tabItems, isBridgeRelated, isActive } = await import("@/lib/nav");
const { productDeployed, productLive, PRODUCTS } = await import("@/lib/products");
const { parseEnv, rpcEndpoints } = await import("@/lib/env");

const s1 = { stage: 1 as const };
const s2 = { stage: 2 as const };
const s3 = { stage: 3 as const };
const token = "0x" + "ab".repeat(20);
const addr = ("0x" + "cd".repeat(20)) as `0x${string}`;
const withContracts = (names: readonly string[]) => ({
  chainId: 46630,
  contracts: Object.fromEntries(names.map((name) => [name, { name, address: addr }])),
});
const fullStack = withContracts([...PRODUCTS.bridge.contracts, ...PRODUCTS.trade.contracts, ...PRODUCTS.pool.contracts]);

describe("stage gating", () => {
  it("maps first path segments to gates", () => {
    expect(gateForPath("/")).toBe(1);
    expect(gateForPath("/spot")).toBe(1);
    expect(gateForPath("/bridge")).toBe(2);
    expect(gateForPath("/reserves/history?x=1")).toBe(2);
    expect(gateForPath("/trade/BTC")).toBe(3);
    expect(gateForPath("/pool")).toBe(3);
    expect(gateForPath("/stake")).toBe("token");
    expect(gateForPath("/unknown")).toBe(1);
  });

  it("opens routes at or below the current stage only", () => {
    expect(routeEnabled("/vault", s1)).toBe(true);
    expect(routeEnabled("/bridge", s1)).toBe(false);
    expect(routeEnabled("/bridge", s2)).toBe(true);
    expect(routeEnabled("/trade", s2)).toBe(false);
    expect(routeEnabled("/trade", s3)).toBe(true);
  });

  it("hides /stake unless a token address is configured", () => {
    expect(gateOpen("token", s3)).toBe(false);
    expect(gateOpen("token", { stage: 1, tokenAddress: token })).toBe(true);
  });

  it("requireGate renders not-found above the stage", () => {
    expect(() => requireGate(3, s1)).toThrow("NEXT_NOT_FOUND");
    expect(() => requireGate(1, s1)).not.toThrow();
  });

  it("always lists Bridge, Trade and Provide, marked soon until live", () => {
    const keys = (ctx: Parameters<typeof navItems>[0], d: Parameters<typeof navItems>[1] = null) => navItems(ctx, d).map((i) => i.key);
    const soon = (ctx: Parameters<typeof navItems>[0], d: Parameters<typeof navItems>[1] = null) =>
      navItems(ctx, d).filter((i) => i.soon).map((i) => i.key);
    expect(keys(s1)).toEqual(expect.arrayContaining(["bridge", "trade", "pool"]));
    expect(keys(s1)).not.toContain("reserves");
    expect(keys(s1)).not.toContain("stake");
    expect(soon(s1)).toEqual(["trade", "pool", "bridge"]);
    expect(soon(s3)).toEqual(["trade", "pool", "bridge"]);
    // Trade and Provide go live with their contracts at any stage; the bridge also needs stage 2.
    expect(soon(s1, fullStack)).toEqual(["bridge"]);
    expect(soon(s2, fullStack)).toEqual([]);
    expect(soon(s3, fullStack)).toEqual([]);
    expect(keys(s2)).toContain("reserves");
    expect(keys({ stage: 1, tokenAddress: token })).toContain("stake");
  });

  it("groups the navigation", () => {
    const groups = navItems(s3, fullStack).map((i) => `${i.group}:${i.key}`);
    expect(groups.slice(0, 5)).toEqual(["launch:launch", "markets:spot", "markets:trade", "markets:pool", "markets:bridge"]);
  });

  it("builds the mobile tab bar from the first three live tabs, Launch first", () => {
    const none = withContracts([]);
    expect(tabItems(s1, none).map((i) => i.key)).toEqual(["launch", "spot", "vault"]);
    expect(tabItems(s3, none).map((i) => i.key)).toEqual(["launch", "spot", "vault"]);
    expect(tabItems(s3, fullStack).map((i) => i.key)).toEqual(["launch", "trade", "spot"]);
  });

  it("serves the product routes at every stage", () => {
    for (const r of ["/bridge", "/trade", "/pool"]) expect(routeServed(r, s1)).toBe(true);
    expect(routeServed("/reserves", s1)).toBe(false);
    expect(routeServed("/vault", s1)).toBe(true);
    expect(routeServed("/govern", s1)).toBe(true);
    expect(navItems(s3, fullStack).map((i) => i.key)).not.toContain("govern");
  });

  it("is live with every contract deployed (and the bridge's stage on)", () => {
    expect(productDeployed("bridge", null)).toBe(false);
    expect(productDeployed("bridge", withContracts(PRODUCTS.bridge.contracts))).toBe(true);
    expect(productDeployed("bridge", withContracts(PRODUCTS.bridge.contracts.slice(1)))).toBe(false);
    expect(productLive("bridge", s1, fullStack)).toBe(false);
    expect(productLive("bridge", s2, fullStack)).toBe(true);
    expect(productLive("trade", s1, fullStack)).toBe(true);
    expect(productLive("pool", s1, withContracts(PRODUCTS.pool.contracts))).toBe(true);
    expect(productLive("trade", s1, withContracts(PRODUCTS.pool.contracts))).toBe(false);
    expect(productLive("trade", s3, fullStack)).toBe(true);
    expect(productLive("pool", s3, withContracts(PRODUCTS.bridge.contracts))).toBe(false);
  });

  it("puts the launchpad first in the navigation", () => {
    expect(navItems(s1)[0]?.key).toBe("launch");
    expect(navItems(s3, fullStack)[0]?.key).toBe("launch");
  });

  it("marks bridge-related routes for the custodial badge", () => {
    for (const p of ["/bridge", "/reserves", "/docs/bridge", "/docs/reserves", "/guides/deposit-btc", "/guides/withdraw-btc"])
      expect(isBridgeRelated(p)).toBe(true);
    for (const p of ["/", "/spot", "/docs", "/bridgework", "/guides/open-a-vault"]) expect(isBridgeRelated(p)).toBe(false);
  });

  it("matches active nav items by segment", () => {
    expect(isActive("/docs/trust", "/docs")).toBe(true);
    expect(isActive("/docsx", "/docs")).toBe(false);
  });
});

describe("environment validation", () => {
  it("applies defaults", () => {
    const e = parseEnv({});
    expect(e.NEXT_PUBLIC_STAGE).toBe(1);
    expect(e.NEXT_PUBLIC_CHAIN_ID).toBe(4663);
    expect(e.NEXT_PUBLIC_BTC_NETWORK).toBe("mainnet");
    expect(e.NEXT_PUBLIC_BTC_EXPLORERS).toEqual([]);
  });

  it("treats blank values as unset", () => {
    const e = parseEnv({ NEXT_PUBLIC_STAGE: "", NEXT_PUBLIC_RPC_PRIMARY: "  " });
    expect(e.NEXT_PUBLIC_STAGE).toBe(1);
    expect(e.NEXT_PUBLIC_RPC_PRIMARY).toBeUndefined();
  });

  it("parses lists and numbers", () => {
    const e = parseEnv({
      NEXT_PUBLIC_STAGE: "3",
      NEXT_PUBLIC_CHAIN_ID: "46630",
      NEXT_PUBLIC_BTC_EXPLORERS: "https://a.example, https://b.example",
    });
    expect(e.NEXT_PUBLIC_STAGE).toBe(3);
    expect(e.NEXT_PUBLIC_CHAIN_ID).toBe(46630);
    expect(e.NEXT_PUBLIC_BTC_EXPLORERS).toEqual(["https://a.example", "https://b.example"]);
  });

  it("rejects invalid values with a readable message", () => {
    expect(() => parseEnv({ NEXT_PUBLIC_STAGE: "4" })).toThrow(/NEXT_PUBLIC_STAGE must be 1, 2 or 3/);
    expect(() => parseEnv({ NEXT_PUBLIC_CHAIN_ID: "1" })).toThrow(/NEXT_PUBLIC_CHAIN_ID must be one of/);
    expect(() => parseEnv({ NEXT_PUBLIC_RPC_PRIMARY: "not a url" })).toThrow(/NEXT_PUBLIC_RPC_PRIMARY/);
    expect(() => parseEnv({ NEXT_PUBLIC_TOKEN_ADDRESS: "0x12" })).toThrow(/NEXT_PUBLIC_TOKEN_ADDRESS/);
    expect(() => parseEnv({ NEXT_PUBLIC_BTC_EXPLORERS: "https://ok.example,nope" })).toThrow(/NEXT_PUBLIC_BTC_EXPLORERS/);
  });

  it("lists RPC endpoints with their origin", () => {
    const fromConfig = rpcEndpoints(parseEnv({}));
    expect(fromConfig).toHaveLength(1);
    expect(fromConfig[0]!.origin).toBe("config");
    const both = rpcEndpoints(
      parseEnv({ NEXT_PUBLIC_RPC_PRIMARY: "https://one.example", NEXT_PUBLIC_RPC_SECONDARY: "https://two.example" }),
    );
    expect(both.map((r) => r.origin)).toEqual(["env", "env"]);
  });
});
