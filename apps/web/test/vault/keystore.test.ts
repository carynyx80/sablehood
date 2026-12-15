import { describe, expect, it } from "vitest";
import type { Address } from "viem";
import type { Backup } from "@sablehood/wots";
import { backupFileName, backupMatches, loadKey, parseBackup, parseBackupText, removeKey, saveKey } from "@/lib/vault/keystore";
import { MemStore } from "./helpers";

const backup: Backup = {
  v: 1,
  kdf: "scrypt",
  N: 1 << 17,
  r: 8,
  p: 1,
  salt: `0x${"11".repeat(16)}`,
  iv: `0x${"22".repeat(12)}`,
  ct: `0x${"33".repeat(48)}`,
  account: "0xabcdef0000000000000000000000000000000001",
  chainId: 46630,
  vault: "0x00000000000000000000000000000000000000c1",
};

describe("backup files", () => {
  it("accepts the Q5.9 shape", () => {
    expect(parseBackup(backup)).toEqual(backup);
    expect(parseBackupText(JSON.stringify(backup))).toEqual(backup);
  });
  it("rejects anything else", () => {
    expect(parseBackupText("not json")).toBeNull();
    expect(parseBackup(null)).toBeNull();
    expect(parseBackup({ ...backup, v: 2 })).toBeNull();
    expect(parseBackup({ ...backup, kdf: "pbkdf2" })).toBeNull();
    expect(parseBackup({ ...backup, N: 1 << 21 })).toBeNull();
    expect(parseBackup({ ...backup, salt: "0x11" })).toBeNull();
    expect(parseBackup({ ...backup, ct: "0x" })).toBeNull();
    expect(parseBackup({ ...backup, account: "0x12" })).toBeNull();
    expect(parseBackup({ ...backup, chainId: 0 })).toBeNull();
  });
  it("matches chain, vault and account case-insensitively", () => {
    expect(backupMatches(backup, 46630, "0x00000000000000000000000000000000000000C1" as Address, "0xABCDEF0000000000000000000000000000000001" as Address)).toBe(true);
    expect(backupMatches(backup, 4663, backup.vault as Address, backup.account as Address)).toBe(false);
    expect(backupMatches(backup, 46630, "0x00000000000000000000000000000000000000c2" as Address, backup.account as Address)).toBe(false);
  });
  it("names the file without secrets", () => {
    expect(backupFileName(backup, 2)).toBe("vault-key-46630-abcdef-epoch2.json");
  });
});

describe("key records", () => {
  it("round-trips and lowercases the root", () => {
    const s = new MemStore();
    const root = `0x${"AB".repeat(32)}` as const;
    const saved = saveKey(s, "scope", { backup, epoch: 3, root }, 42);
    expect(saved).toEqual({ v: 1, backup, epoch: 3, root: root.toLowerCase(), savedAt: 42 });
    expect(loadKey(s, "scope")).toEqual(saved);
    expect(loadKey(s, "other")).toBeNull();
    removeKey(s, "scope");
    expect(loadKey(s, "scope")).toBeNull();
  });
  it("never returns a damaged record", () => {
    const s = new MemStore();
    s.setItem("vault:key:x", "{");
    expect(loadKey(s, "x")).toBeNull();
    s.setItem("vault:key:x", JSON.stringify({ v: 1, backup, epoch: 300, root: `0x${"00".repeat(32)}` }));
    expect(loadKey(s, "x")).toBeNull();
    s.setItem("vault:key:x", JSON.stringify({ v: 1, backup: { ...backup, iv: "0x" }, epoch: 0, root: `0x${"00".repeat(32)}` }));
    expect(loadKey(s, "x")).toBeNull();
  });
});
