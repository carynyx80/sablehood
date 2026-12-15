import { describe, expect, it, vi } from "vitest";
import { encodeAbiParameters, encodeEventTopics, zeroAddress } from "viem";

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

const { PONS, launchCopy } = await import("@/config");
const { amountIn, amountOut, progressBps, quoteBuy, quoteSell, reservedFor, spotPrice, spotPriceX18, toSignificant, withTolerance, BPS, PRICE_EXTRA_DECIMALS } = await import("@/lib/launch/math");
const { buildTokenParams, findTokenLaunched, percentToBps, validateLaunchForm, LIMITS } = await import("@/lib/launch/params");
const { launchpadAvailability, ponsTokenUrl } = await import("@/lib/launch/availability");
const { ponsFactoryAbi, ponsCurveAbi, erc20Abi } = await import("@/lib/launch/abi");
const { btcPairUsable, launchOpen, readBtcPair, readQuoteAsset } = await import("@/lib/launch/reads");
const { amount, price } = await import("@/features/launch/parts");
const { gateForPath } = await import("@/lib/stage");
const { navItems } = await import("@/lib/nav");

const E = 10n ** 18n;
// A fresh ETH-paired curve with the shape Pons' docs describe (supply, phantom reserve, threshold are inputs here).
const supply = 1_000_000_000n * E;
const phantom = 168n * 10n ** 16n; // 1.68
const threshold = 42n * 10n ** 17n; // 4.2
const reserved = reservedFor(supply, phantom, threshold);
const fresh = { quoteReserve: phantom, tokenReserve: supply, sellableTokens: supply - reserved, feeBps: 100n, creatorTaxBps: 0n };

describe("curve math (Pons' quote arithmetic)", () => {
  it("reserves 2/7 of supply when the threshold is 2.5x the phantom reserve", () => {
    expect(reserved).toBe((supply * 2n) / 7n);
  });

  it("raises exactly the threshold when the sellable allocation is bought out", () => {
    const net = amountIn(fresh.sellableTokens, phantom, supply);
    // constant product: k / reserved - phantom = threshold (integer rounding within a few wei)
    expect(net - threshold).toBeGreaterThanOrEqual(0n);
    expect(net - threshold).toBeLessThan(10n);
  });

  it("takes fees off the input before pricing a buy", () => {
    const q = quoteBuy(fresh, E, 0n);
    expect(q.fees).toBe(E / 100n);
    expect(q.tokensOut).toBe(amountOut(E - E / 100n, phantom, supply));
    expect(q.refund).toBe(0n);
    expect(q.clamped).toBe(false);
  });

  it("caps the snipe tax so a buyer nets at least 1%", () => {
    const q = quoteBuy(fresh, E, 9_900n);
    expect(q.snipeBps).toBe(BPS - 100n - 0n - 100n);
    expect(q.tokensOut).toBe(amountOut(E - E / 100n - (E * q.snipeBps) / BPS, phantom, supply));
  });

  it("clamps a buy at the reserved allocation and refunds the rest", () => {
    const q = quoteBuy(fresh, 100n * E, 0n);
    expect(q.clamped).toBe(true);
    expect(q.tokensOut).toBe(fresh.sellableTokens);
    expect(q.spent).toBeLessThan(100n * E);
    expect(q.spent).toBeGreaterThan(threshold);
    expect(q.refund).toBe(100n * E - q.spent);
  });

  it("quotes nothing when the curve has sold out", () => {
    const q = quoteBuy({ ...fresh, sellableTokens: 0n }, E, 0n);
    expect(q.tokensOut).toBe(0n);
    expect(q.spent).toBe(0n);
    expect(q.refund).toBe(E);
  });

  it("prices a sell first and takes fees off the output", () => {
    const after = { ...fresh, quoteReserve: phantom + E, tokenReserve: supply - amountOut(E, phantom, supply), creatorTaxBps: 200n };
    const tokensIn = 1_000_000n * E;
    const gross = amountOut(tokensIn, after.tokenReserve, after.quoteReserve);
    const s = quoteSell(after, tokensIn);
    expect(s.fees).toBe((gross * 100n) / BPS + (gross * 200n) / BPS);
    expect(s.quoteOut).toBe(gross - s.fees);
  });

  it("applies a tolerance downwards and rejects nonsense", () => {
    expect(withTolerance(10_000n, 100n)).toBe(9_900n);
    expect(withTolerance(999n, 0n)).toBe(999n);
    expect(() => withTolerance(1n, 10_001n)).toThrow();
  });

  it("measures progress on the token side", () => {
    expect(progressBps(supply, reserved, supply - reserved)).toBe(0n);
    expect(progressBps(supply, reserved, 0n)).toBe(BPS);
    expect(progressBps(supply, reserved, (supply - reserved) / 2n)).toBe(5_000n);
    expect(progressBps(100n, 100n, 0n)).toBe(0n);
  });

  it("shows a spot price in quote per whole token", () => {
    expect(spotPrice(phantom, supply, 18)).toBe((phantom * E) / supply);
    expect(spotPrice(1n, 0n, 18)).toBe(0n);
  });
});

describe("launch form", () => {
  const ok = { name: "Lantern", symbol: "LNTN", description: "", logo: "", twitter: "", telegram: "", website: "", creatorTaxPct: "", buybackEnabled: true };

  it("parses percent to bps", () => {
    expect(percentToBps("")).toBe(0);
    expect(percentToBps("1.5")).toBe(150);
    expect(percentToBps("10")).toBe(1000);
    expect(percentToBps("0.01")).toBe(1);
    expect(percentToBps("1.234")).toBeNull();
    expect(percentToBps("-1")).toBeNull();
  });

  it("accepts a minimal form and enforces Pons' metadata caps", () => {
    expect(validateLaunchForm(ok, 1000)).toEqual([]);
    expect(validateLaunchForm({ ...ok, name: " " }, 1000)).toContain("name");
    expect(validateLaunchForm({ ...ok, name: "x".repeat(LIMITS.name + 1) }, 1000)).toContain("name");
    expect(validateLaunchForm({ ...ok, symbol: "é".repeat(9) }, 1000)).toContain("symbol"); // 18 bytes
    expect(validateLaunchForm({ ...ok, description: "x".repeat(LIMITS.description + 1) }, 1000)).toContain("description");
    expect(validateLaunchForm({ ...ok, logo: "http://insecure.example/x.png" }, 1000)).toContain("logo");
    expect(validateLaunchForm({ ...ok, logo: "ipfs://bafy" }, 1000)).toEqual([]);
    expect(validateLaunchForm({ ...ok, website: "x".repeat(LIMITS.social + 1) }, 1000)).toContain("social");
    expect(validateLaunchForm({ ...ok, creatorTaxPct: "10.01" }, 1000)).toContain("creatorTax");
    expect(validateLaunchForm({ ...ok, creatorTaxPct: "10" }, 1000)).toEqual([]);
  });

  it("builds TokenParams that keep the launching wallet as creator fee recipient", () => {
    const me = "0x00000000000000000000000000000000000000aa" as const;
    const econ = `0x${"11".repeat(32)}` as const;
    const salt = `0x${"22".repeat(32)}` as const;
    const p = buildTokenParams({ ...ok, name: " Lantern ", creatorTaxPct: "2.5" }, me, econ, salt);
    expect(p.name).toBe("Lantern");
    expect(p.creatorFeeRecipient).toBe(me);
    expect(p.creatorTaxBps).toBe(250);
    expect(p.expectedEconomics).toBe(econ);
    expect(p.salt).toBe(salt);
    expect(p.socials.discord).toBe("");
  });

  it("finds the launched token in a receipt from the factory only", () => {
    const factory = "0x7eD598BcEf8bd9Edd8C97A195C6d13f40801EC7e" as const;
    const token = "0x1111111111111111111111111111111111111111" as const;
    const curve = "0x2222222222222222222222222222222222222222" as const;
    const deployer = "0x3333333333333333333333333333333333333333" as const;
    const topics = encodeEventTopics({ abi: ponsFactoryAbi, eventName: "TokenLaunched", args: { token, curve, deployer } });
    const data = encodeAbiParameters([{ type: "address" }, { type: "uint256" }, { type: "uint256" }], [zeroAddress, 0n, threshold]);
    const log = { address: factory.toLowerCase() as `0x${string}`, topics: topics as [`0x${string}`, ...`0x${string}`[]], data };
    expect(findTokenLaunched([log], factory)).toEqual({ token, curve, deployer });
    expect(findTokenLaunched([{ ...log, address: deployer }], factory)).toBeNull();
    expect(findTokenLaunched([], factory)).toBeNull();
  });
});

describe("launchpad availability", () => {
  const reg = { address: "0x4444444444444444444444444444444444444444" as const, block: "12" };

  it("marks only the chain-checked mainnet Pons and BTC addresses verified (L1, L7); the token page stays unverified (L2)", () => {
    const p = PONS[4663]!;
    for (const s of [p.factory, p.launchAndBuy, p.btcPair, p.tokenPageBase]) {
      expect(s.sourceUrl).toMatch(/^https:\/\//);
      expect(s.vItem).toMatch(/^L\d$/);
    }
    for (const s of [p.factory, p.launchAndBuy, p.btcPair]) {
      expect(s.verified).toBe(true);
      expect(s.asOf).toBe("2026-12-15");
    }
    expect(p.tokenPageBase.verified).toBe(false);
    expect(PONS[46630]).toBeNull();
  });

  it("refuses to call Pons while any address is unverified, or without our registry", () => {
    expect(launchpadAvailability(PONS[4663], reg)).toMatchObject({ ok: true });
    expect(launchpadAvailability(PONS[46630], reg)).toMatchObject({ ok: false, reason: "no-pons" });
    const p = PONS[4663]!;
    const unverified = { ...p, factory: { ...p.factory, verified: false } };
    expect(launchpadAvailability(unverified, reg)).toMatchObject({ ok: false, reason: "unverified" });
    const verified = {
      ...p,
      factory: { ...p.factory, verified: true },
      launchAndBuy: { ...p.launchAndBuy, verified: true },
      btcPair: { ...p.btcPair, verified: true },
    };
    // The BTC pair token is part of the gate.
    expect(launchpadAvailability({ ...verified, btcPair: { ...p.btcPair, verified: false } }, reg)).toMatchObject({ ok: false, reason: "unverified" });
    expect(launchpadAvailability(verified, null)).toMatchObject({ ok: false, reason: "no-registry" });
    const a = launchpadAvailability(verified, reg);
    expect(a.ok).toBe(true);
    if (a.ok) {
      expect(a.registryBlock).toBe(12n);
      expect(a.btc).toBe(p.btcPair.value);
      // Pons' token page is only a link: hidden while unverified, shown once verified.
      expect(a.tokenPageBase).toBeNull();
    }
    const b = launchpadAvailability({ ...verified, tokenPageBase: { ...p.tokenPageBase, verified: true } }, reg);
    if (b.ok && b.tokenPageBase) expect(ponsTokenUrl(b.tokenPageBase, "0xabc")).toBe(`${p.tokenPageBase.value}/0xabc`);
    else throw new Error("expected a live availability with a token page");
  });

  it("pairs with the Robinhood Chain BTC token, not the Merlin-chain WBTC candidate", () => {
    expect(PONS[4663]!.btcPair.value).toBe("0xCEC185eB182c47d1bA1EFc84e6959e18cd620Be4");
    expect(PONS[4663]!.btcPair.vItem).toBe("L7");
  });
});

describe("BTC pairing", () => {
  const factory = "0x7eD598BcEf8bd9Edd8C97A195C6d13f40801EC7e" as const;
  const btc = "0xCEC185eB182c47d1bA1EFc84e6959e18cd620Be4" as const;
  type Call = { address: string; functionName: string; args?: readonly unknown[] };
  /** A read client answering from a table (test-only; the app always reads through the dual-RPC path). */
  const client = (answers: Record<string, unknown>) => ({
    readContract: async (c: Call) => {
      const k = `${c.address.toLowerCase()}:${c.functionName}`;
      if (!(k in answers)) throw new Error(`unexpected read ${k}`);
      return answers[k];
    },
    getBalance: async () => 0n,
    getBlock: async () => ({ timestamp: 0n }),
  });
  const ok = {
    [`${btc.toLowerCase()}:symbol`]: "cbBTC",
    [`${btc.toLowerCase()}:decimals`]: 8,
    [`${factory.toLowerCase()}:approvedPairTokens`]: true,
    [`${factory.toLowerCase()}:pairTokenEconomics`]: [4_718_282n, 11_795_705n, 8],
  };

  it("declares the Pons and ERC-20 reads the pairing needs", () => {
    const names = (abi: readonly { type: string; name?: string }[]) => abi.filter((x) => x.type === "function").map((x) => x.name);
    expect(names(ponsFactoryAbi)).toEqual(expect.arrayContaining(["approvedPairTokens", "pairTokenEconomics", "previewLaunchEconomics"]));
    expect(names(ponsCurveAbi)).toEqual(expect.arrayContaining(["pairToken", "isNativeQuote"]));
    expect(names(erc20Abi)).toEqual(expect.arrayContaining(["approve", "allowance", "decimals", "balanceOf", "symbol"]));
  });

  it("reads decimals and symbol from the token and Pons' standing from the factory", async () => {
    const p = await readBtcPair(client(ok) as never, factory, btc, 1n);
    expect(p).toMatchObject({ symbol: "cbBTC", decimals: 8, approved: true, phantomQuote: 4_718_282n, graduationThreshold: 11_795_705n, native: false });
    expect(btcPairUsable(p)).toBe(true);
  });

  it("keeps launching closed unless Pons approves BTC with nonzero, consistent economics", async () => {
    const no = await readBtcPair(client({ ...ok, [`${factory.toLowerCase()}:approvedPairTokens`]: false }) as never, factory, btc, 1n);
    expect(btcPairUsable(no)).toBe(false);
    const zero = await readBtcPair(client({ ...ok, [`${factory.toLowerCase()}:pairTokenEconomics`]: [0n, 0n, 0] }) as never, factory, btc, 1n);
    expect(btcPairUsable(zero)).toBe(false);
    const wrongDecimals = await readBtcPair(client({ ...ok, [`${factory.toLowerCase()}:pairTokenEconomics`]: [1n, 2n, 18] }) as never, factory, btc, 1n);
    expect(btcPairUsable(wrongDecimals)).toBe(false);
    expect(launchCopy.btc.notApproved).toBe("Pons has not approved BTC as a pair asset yet; launches open when it does.");
  });

  it("opens signing only when every live condition holds", async () => {
    const pair = await readBtcPair(client(ok) as never, factory, btc, 1n);
    const t = {
      launchFee: 5n * 10n ** 14n,
      btc: pair,
      config: { id: 0n, supply: 10n ** 27n, curveFeeBps: 100n, economics: `0x${"ab".repeat(32)}` as const },
      maxCreatorTaxBps: 1000n,
      canLaunch: true,
      routerMatches: true,
      registryFactoryMatches: true,
      registryPairMatches: true,
      registrationWindow: 86_400n,
      account: null,
    };
    expect(launchOpen(t)).toBe(true);
    expect(launchOpen({ ...t, registryPairMatches: false })).toBe(false);
    expect(launchOpen({ ...t, btc: { ...pair, approved: false } })).toBe(false);
    expect(launchOpen({ ...t, config: null })).toBe(false);
    expect(launchOpen({ ...t, canLaunch: false })).toBe(false);
  });

  it("treats the zero pair token as the native coin and reads any other asset", async () => {
    expect(await readQuoteAsset(client({}) as never, zeroAddress, 1n)).toMatchObject({ native: true, decimals: 18 });
    expect(await readQuoteAsset(client(ok) as never, btc, 1n)).toMatchObject({ native: false, symbol: "cbBTC", decimals: 8 });
  });

  it("formats BTC amounts with the token's own decimals", () => {
    const unit = { symbol: "cbBTC", decimals: 8 };
    expect(amount(11_795_705n, unit, 8)).toBe("0.11795705 cbBTC");
    expect(amount(10n ** 18n, { symbol: "X", decimals: 18 })).toBe("1 X");
  });

  it("keeps a price far below one raw BTC unit visible", () => {
    // Live shape of a cbBTC-paired curve: ~4.7M sats of quote against ~1e27 raw tokens (18 decimals).
    const qr = 4_758_440n;
    const tr = 991_561_307_448_175_617_876_314_733n;
    expect(spotPrice(qr, tr, 18)).toBe(0n); // the old integer price rounds to zero for an 8-decimal quote
    const x = spotPriceX18(qr, tr, 18);
    expect(x).toBeGreaterThan(0n);
    expect(toSignificant(x, 8 + PRICE_EXTRA_DECIMALS, 4)).toBe("0.00000000004798");
    expect(price(x, { symbol: "cbBTC", decimals: 8 })).toBe("0.00000000004798 cbBTC");
  });

  it("keeps significant digits without rounding up", () => {
    expect(toSignificant(0n, 8)).toBe("0");
    expect(toSignificant(123_456_789n, 8, 4)).toBe("1.234");
    expect(toSignificant(12_345_678_900n, 8, 4)).toBe("123.4");
    expect(toSignificant(1_000n, 8, 4)).toBe("0.00001");
  });
});

describe("launch route and copy", () => {
  it("is a stage-1 route in the navigation", () => {
    expect(gateForPath("/launch")).toBe(1);
    expect(gateForPath("/launch/0xabc")).toBe(1);
    expect(navItems({ stage: 1 }).map((i) => i.key)).toContain("launch");
  });

  it("names Pons as the protocol and carries the risk note", () => {
    expect(launchCopy.form.submit).toMatch(/Pons/);
    expect(launchCopy.risk.items.join(" ")).toMatch(/lose all/);
    expect(launchCopy.risk.items.join(" ")).toMatch(/third-party/);
    expect(launchCopy.risk.items.join(" ")).toMatch(/wrapped BTC token/);
  });

  it("leads the navigation with Launch and no longer refuses non-ETH curves", () => {
    expect(navItems({ stage: 1 })[0]?.key).toBe("launch");
    expect(JSON.stringify(launchCopy)).not.toMatch(/priced in ETH/);
  });
});
