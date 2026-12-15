import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

const { gateForPath, gateOpen, requireGate, routeEnabled } = await import("@/lib/stage");
const { navItems, tabItems, isBridgeRelated, isActive } = await import("@/lib/nav");
const { parseEnv, rpcEndpoints } = await import("@/lib/env");

const s1 = { stage: 1 as const };
const s2 = { stage: 2 as const };
const s3 = { stage: 3 as const };
const token = "0x" + "ab".repeat(20);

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

  it("hides navigation for routes above the stage", () => {
    const keys = (ctx: Parameters<typeof navItems>[0]) => navItems(ctx).map((i) => i.key);
    expect(keys(s1)).not.toContain("bridge");
    expect(keys(s1)).not.toContain("trade");
    expect(keys(s1)).not.toContain("stake");
    expect(keys(s2)).toContain("bridge");
    expect(keys(s2)).toContain("reserves");
    expect(keys(s2)).not.toContain("pool");
    expect(keys(s3)).toEqual(expect.arrayContaining(["trade", "pool", "bridge"]));
    expect(keys({ stage: 1, tokenAddress: token })).toContain("stake");
  });

  it("builds the mobile tab bar from the first three enabled tabs, Launch first", () => {
    expect(tabItems(s1).map((i) => i.key)).toEqual(["launch", "spot", "vault"]);
    expect(tabItems(s3).map((i) => i.key)).toEqual(["launch", "trade", "spot"]);
  });

  it("puts the launchpad first in the navigation", () => {
    expect(navItems(s1)[0]?.key).toBe("launch");
    expect(navItems(s3)[0]?.key).toBe("launch");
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
