import { describe, expect, it } from "vitest";
import { risk, withinBounds, MARKETS, STOCK_TOKENS, brand } from "../src";

function walk(o: unknown, out: { path: string; v: any }[] = [], p = ""): typeof out {
  if (o && typeof o === "object") {
    const r = o as Record<string, unknown>;
    if ("value" in r && "min" in r && "max" in r) out.push({ path: p, v: r });
    else for (const k of Object.keys(r)) walk(r[k], out, p ? `${p}.${k}` : k);
  }
  return out;
}

describe("config", () => {
  it("every [DEFAULT] risk value is within its bounds", () => {
    const all = walk(risk);
    expect(all.length).toBeGreaterThan(20);
    for (const { path, v } of all) expect(withinBounds(v), path).toBe(true);
  });
  it("no enabled market without verified feeds", () => {
    for (const list of Object.values(MARKETS))
      for (const m of list) if (m.enabled) expect(m.primaryFeed?.verified).toBe(true);
  });
  it("stock allowlist entries are all verified", () => {
    for (const list of Object.values(STOCK_TOKENS)) for (const t of list) expect(t.address.verified).toBe(true);
  });
  it("sats token has 0 decimals", () => expect(brand.satsToken.decimals).toBe(0));
});
