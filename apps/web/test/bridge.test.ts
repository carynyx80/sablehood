import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { deriveDepositAddress } from "@sablehood/btc";
import { parseCustody } from "@/lib/bridge/custody";
import { checkDepositAddress, bitcoinUri } from "@/lib/bridge/deposit";
import { parseSatsInput, parseWithdrawAddress, receiveRange, withdrawProblems } from "@/lib/bridge/amounts";
import { bucketInfo, confirmationState, coverageBps, displayHash, internalHash, isOverdue, pauseInfo, queuePosition, secondsUntilOverdue } from "@/lib/bridge/state";
import { bridgeAddresses, depositState, mintBlocker, withdrawalState } from "@/lib/bridge/contracts";
import { scanLogs } from "@/lib/bridge/reads";
import { txLinks, addressLinks } from "@/lib/bridge/explorers";
import { bridgeTone, statusSchema } from "@/lib/statusApi";

const kat = JSON.parse(readFileSync(new URL("../../../kat/btc.json", import.meta.url), "utf8"));
const XPUBS: [string, string, string] = kat.addresses.depositXpubs;
const DEPOSITS: { network: "mainnet" | "testnet" | "signet" | "regtest"; index: number; address: string; scriptHash: string }[] = kat.addresses.deposits;

describe("custody record", () => {
  it("is absent when the deployment has none", () => {
    expect(parseCustody({ contracts: {} }).status).toBe("absent");
    expect(parseCustody(undefined).status).toBe("absent");
  });
  it("parses three xpubs, computes fingerprints and the descriptor", () => {
    const r = parseCustody({ custody: { threshold: 2, xpubs: XPUBS, roles: ["Signer A", "Signer B", "Signer C"] } });
    expect(r.status).toBe("published");
    if (r.status !== "published") return;
    for (const k of r.custody.keys) expect(k.fingerprint).toMatch(/^[0-9a-f]{8}$/);
    expect(r.custody.descriptor).toMatch(/^wsh\(sortedmulti\(2,\[[0-9a-f]{8}\]xpub.+\/0\/\*,\[[0-9a-f]{8}\]xpub.+\/0\/\*,\[[0-9a-f]{8}\]xpub.+\/0\/\*\)\)$/);
    expect(r.custody.keys[1].role).toBe("Signer B");
  });
  it("refuses malformed records and private keys", () => {
    expect(parseCustody({ custody: { threshold: 2, xpubs: XPUBS.slice(0, 2) } }).status).toBe("invalid");
    expect(parseCustody({ custody: { threshold: 4, xpubs: XPUBS } }).status).toBe("invalid");
    const xprv = "xprv9s21ZrQH143K3QTDL4LXw2F7HEK3wJUD2nW2nRk4stbPy6cq3jPPqjiChkVvvNKmPGJxWUtg6LnF5kejMRNNU3TGtRBeJgk33yuGBxrMPHi";
    expect(parseCustody({ custody: { threshold: 2, xpubs: [xprv, XPUBS[1], XPUBS[2]] } }).status).toBe("invalid");
  });
});

describe("deposit address check (derived vs on-chain scriptHash)", () => {
  const custody = (() => {
    const r = parseCustody({ custody: { threshold: 2, xpubs: XPUBS } });
    if (r.status !== "published") throw new Error("fixture");
    return r.custody;
  })();
  it.each(DEPOSITS)("matches the KAT address for $network index $index", (d) => {
    const r = checkDepositAddress({ requested: true, index: d.index, scriptHash: `0x${d.scriptHash}` }, custody, d.network);
    expect(r.status).toBe("match");
    if (r.status === "match") expect(r.derived.address).toBe(d.address);
  });
  it("flags a mismatch and never returns an address to show", () => {
    const d = DEPOSITS[0]!;
    const r = checkDepositAddress({ requested: true, index: d.index + 1, scriptHash: `0x${d.scriptHash}` }, custody, d.network);
    expect(r.status).toBe("mismatch");
  });
  it("waits for registration, and refuses without published keys", () => {
    const zero = `0x${"00".repeat(32)}`;
    expect(checkDepositAddress({ requested: false, index: 0, scriptHash: zero }, custody, "mainnet").status).toBe("not-requested");
    expect(checkDepositAddress({ requested: true, index: 3, scriptHash: zero }, custody, "mainnet")).toEqual({ status: "awaiting-registration", index: 3 });
    expect(checkDepositAddress({ requested: true, index: 0, scriptHash: `0x${DEPOSITS[0]!.scriptHash}` }, null, "mainnet").status).toBe("no-descriptor");
  });
  it("regtest addresses use the bcrt prefix", () => {
    const a = deriveDepositAddress(XPUBS, 5, "regtest");
    expect(a.address.startsWith("bcrt1q")).toBe(true);
    expect(bitcoinUri(a.address)).toBe(`bitcoin:${a.address}`);
  });
});

describe("withdrawal inputs", () => {
  it("parses exact sats from sats and BTC", () => {
    expect(parseSatsInput("25,000", "sats")).toBe(25_000n);
    expect(parseSatsInput("0.0002", "btc")).toBe(20_000n);
    expect(parseSatsInput("0.000000001", "btc")).toBeNull();
    expect(parseSatsInput("1.5", "sats")).toBeNull();
    expect(parseSatsInput("21000001", "btc")).toBeNull();
    expect(parseSatsInput("", "sats")).toBeNull();
  });
  it("validates addresses per network and type", () => {
    for (const v of kat.addresses.valid as { address: string; network: "mainnet" | "testnet" | "signet" | "regtest"; script: string; type: string }[]) {
      const r = parseWithdrawAddress(v.address, v.network);
      if (["p2wpkh", "p2wsh", "p2tr", "p2pkh", "p2sh"].includes(v.type)) {
        expect(r).toEqual({ ok: true, type: v.type, scriptHex: v.script.toLowerCase() });
      } else expect(r.ok).toBe(false);
    }
    expect(parseWithdrawAddress("", "mainnet")).toEqual({ ok: false, reason: "empty" });
    // a mainnet address is not valid on testnet
    expect(parseWithdrawAddress("bc1qvyq0cc6rahyvsazfdje0twl7ez82ndmuac2lhv", "testnet").ok).toBe(false);
    // checksum error
    expect(parseWithdrawAddress("bc1qvyq0cc6rahyvsazfdje0twl7ez82ndmuac2lhw", "mainnet").ok).toBe(false);
  });
  it("applies the contract's withdrawal conditions", () => {
    const base = { minWithdrawalSats: 20_000n, balance: 100_000n };
    expect(withdrawProblems({ ...base, sats: 50_000n, maxFeeSats: 1_000n })).toEqual([]);
    expect(withdrawProblems({ ...base, sats: 10_000n, maxFeeSats: 1_000n })).toEqual(["below-min"]);
    expect(withdrawProblems({ ...base, sats: 200_000n, maxFeeSats: 1_000n })).toEqual(["balance"]);
    expect(withdrawProblems({ ...base, sats: 50_000n, maxFeeSats: 50_000n })).toEqual(["fee-too-high"]);
    expect(withdrawProblems({ ...base, sats: null, maxFeeSats: null })).toEqual(["amount", "fee"]);
    expect(receiveRange(50_000n, 1_200n)).toEqual({ min: 48_800n, max: 50_000n });
  });
});

describe("bridge state helpers", () => {
  it("pause expires by itself at pausedUntil", () => {
    expect(pauseInfo(0n, 1_000n)).toEqual({ paused: false, until: null, remainingSec: null });
    expect(pauseInfo(2_000n, 1_000n)).toEqual({ paused: true, until: 2_000, remainingSec: 1_000 });
    expect(pauseInfo(2_000n, 2_000n).paused).toBe(false);
  });
  it("token bucket: capacity is half the daily limit, linear refill", () => {
    const b = bucketInfo({ mintLimitPer24hSats: 200_000_000n }, 25_000_000n, 86_400n);
    expect(b.capacity).toBe(100_000_000n);
    expect(b.refillPerHour).toBe(4_166_666n);
    expect(b.secondsToFull).toBe(64_800);
    expect(b.fill).toBeCloseTo(0.25);
    expect(bucketInfo({ mintLimitPer24hSats: 200_000_000n }, 100_000_000n, 86_400n).secondsToFull).toBe(0);
  });
  it("confirmations follow the relay's best chain", () => {
    const base = { known: true, inBestChain: true, height: 100n, bestHeight: 104n, minConf: 6 };
    expect(confirmationState(base)).toEqual({ status: "confirming", height: 100, confirmations: 5, needed: 6 });
    expect(confirmationState({ ...base, bestHeight: 105n })).toEqual({ status: "confirmed", height: 100, confirmations: 6, needed: 6 });
    expect(confirmationState({ ...base, inBestChain: false }).status).toBe("not-in-best-chain");
    expect(confirmationState({ ...base, known: false }).status).toBe("unknown-block");
  });
  it("overdue and queue position", () => {
    expect(isOverdue({ state: "pending", requestedAt: 1_000n }, 3_600, 4_600n)).toBe(false);
    expect(isOverdue({ state: "pending", requestedAt: 1_000n }, 3_600, 4_601n)).toBe(true);
    expect(isOverdue({ state: "paid", requestedAt: 1_000n }, 3_600, 9_999n)).toBe(false);
    expect(secondsUntilOverdue(1_000n, 3_600, 2_000n)).toBe(2_600);
    const earlier = [
      { id: 3n, state: "paid" },
      { id: 4n, state: "pending" },
      { id: 5n, state: "pending" },
    ];
    expect(queuePosition(6n, earlier, true)).toEqual({ status: "exact", ahead: 2 });
    expect(queuePosition(5n, earlier, true)).toEqual({ status: "exact", ahead: 1 });
    expect(queuePosition(9n, earlier, false)).toEqual({ status: "at-least", ahead: 2 });
  });
  it("hash byte order and coverage", () => {
    const internal = "0x" + "00".repeat(31) + "ff";
    expect(displayHash(internal)).toBe("ff" + "00".repeat(31));
    expect(internalHash("ff" + "00".repeat(31))).toBe(internal);
    expect(internalHash("xyz")).toBeNull();
    expect(coverageBps(150n, 100n)).toBe(15_000n);
    expect(coverageBps(5n, 0n)).toBeNull();
  });
  it("enum mapping matches SableBridge", () => {
    expect([0, 1, 2, 3, 4].map(depositState)).toEqual(["none", "minted", "queued", "overcap", "refunded"]);
    expect([0, 1, 2].map(withdrawalState)).toEqual(["none", "pending", "paid"]);
    expect([0, 1, 2, 3, 4, 5].map(mintBlocker)).toEqual(["none", "paused", "withdrawalOverdue", "rateLimit", "supplyCap", "reserveUnhealthy"]);
  });
  it("needs the whole stack in the deployment", () => {
    const a = (n: number) => `0x${String(n).repeat(40)}` as `0x${string}`;
    const contracts = {
      BtcHeaderRelay: { name: "BtcHeaderRelay", address: a(1), block: "12" },
      DepositRegistry: { name: "DepositRegistry", address: a(2), block: "13" },
      ReserveLedger: { name: "ReserveLedger", address: a(3), block: "14" },
      SableSats: { name: "SableSats", address: a(4), block: "15" },
      SableBridge: { name: "SableBridge", address: a(5), block: "16" },
    };
    expect(bridgeAddresses({ chainId: 1, contracts })).toMatchObject({ relay: a(1), bridge: a(5), fromBlock: 12n });
    const { SableBridge: _omit, ...partial } = contracts;
    expect(bridgeAddresses({ chainId: 1, contracts: partial })).toBeNull();
    expect(bridgeAddresses(null)).toBeNull();
  });
});

describe("event scan fallback", () => {
  it("returns one call when the node accepts the range", async () => {
    const calls: [bigint, bigint][] = [];
    const r = await scanLogs(async (f, t) => (calls.push([f, t]), [1]), 0n, 50_000n);
    expect(r).toEqual({ items: [1], truncated: false });
    expect(calls).toHaveLength(1);
  });
  it("splits into windows when the node refuses the full range", async () => {
    const r = await scanLogs(async (f, t) => {
      if (t - f > 10_000n) throw new Error("range too large");
      return [Number(f)];
    }, 5n, 25_004n);
    expect(r.truncated).toBe(false);
    expect(r.items).toEqual([5, 5_005, 15_005]);
  });
});

describe("explorer links", () => {
  it("only from configured bases", () => {
    expect(txLinks("ab", [])).toEqual([]);
    expect(txLinks("ab", ["https://one.example/", "https://two.example/api"])).toEqual([
      { host: "one.example", href: "https://one.example/tx/ab" },
      { host: "two.example", href: "https://two.example/api/tx/ab" },
    ]);
    expect(addressLinks("bc1x", ["https://one.example"])[0]!.href).toBe("https://one.example/address/bc1x");
  });
});

describe("/v1/status shape", () => {
  const body = {
    ok: false,
    chainId: 46630,
    contracts: "deployed",
    rpc: [{ name: "archive", host: "rpc.example", ok: true, latencyMs: 12, blockNumber: "100" }],
    bitcoin: { core: { ok: false, error: "not-configured" }, second: { ok: false, error: "not-configured" }, agree: null },
    db: { ok: false, error: "not-configured" },
    services: { error: "not-configured" },
    balances: [],
    bridge: { reserveHealthy: false, anyOverdue: false, overdueCount: null, paused: true, mintHeadroomSats: "0" },
    at: "2026-12-14T00:00:00.000Z",
  };
  it("parses the api's answer and grades the bridge", () => {
    const r = statusSchema.safeParse(body);
    expect(r.success).toBe(true);
    expect(bridgeTone(r.data!.bridge)).toBe("ember");
    expect(bridgeTone({ reserveHealthy: true, anyOverdue: false, overdueCount: 0, paused: true, mintHeadroomSats: "1" })).toBe("lamp");
    expect(bridgeTone({ reserveHealthy: true, anyOverdue: false, overdueCount: 0, paused: false, mintHeadroomSats: "1" })).toBe("rise");
    expect(bridgeTone(null)).toBe("neutral");
    expect(statusSchema.safeParse({ ...body, contracts: "maybe" }).success).toBe(false);
  });
});
