import { scryptAsync } from "@noble/hashes/scrypt.js";
import { type BytesLike, type Hex, toBytes, toHex, utf8 } from "./bytes.js";

/** Backup file format (Q5.9). Binary fields are lowercase 0x-hex (Q4). `ct` includes the 16-byte GCM tag. */
export interface Backup {
  v: 1;
  kdf: "scrypt";
  N: number;
  r: number;
  p: number;
  salt: Hex;
  iv: Hex;
  ct: Hex;
  account: Hex;
  chainId: number;
  vault: Hex;
}

export interface BackupContext {
  account: Hex;
  chainId: number;
  vault: Hex;
}

export interface EncryptOptions {
  /** scrypt cost. Default 2^17 (the spec value). Lower values are for tests only. */
  N?: number;
  /** Progress of the key derivation, 0..1. */
  onProgress?: (fraction: number) => void;
}

export const SCRYPT_N = 1 << 17;
export const SCRYPT_R = 8;
export const SCRYPT_P = 1;

/** Thrown when decryption fails: wrong password or a modified backup file. */
export class DecryptError extends Error {
  constructor() {
    super("could not decrypt the backup: wrong password or the file was modified");
    this.name = "DecryptError";
  }
}

function subtle(): SubtleCrypto {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error("WebCrypto (crypto.subtle) is not available in this environment");
  return s;
}

function isPow2(n: number): boolean {
  return Number.isInteger(n) && n > 1 && (n & (n - 1)) === 0;
}

async function deriveKey(
  password: string,
  salt: Uint8Array,
  N: number,
  r: number,
  p: number,
  onProgress?: (f: number) => void,
): Promise<CryptoKey> {
  const pw = utf8(password.normalize("NFKC"));
  const raw = await scryptAsync(pw, salt, {
    N,
    r,
    p,
    dkLen: 32,
    maxmem: 2 ** 31,
    ...(onProgress ? { onProgress } : {}),
  });
  pw.fill(0);
  const key = await subtle().importKey("raw", raw, { name: "AES-GCM" }, false, [
    "encrypt",
    "decrypt",
  ]);
  raw.fill(0);
  return key;
}

/** Encrypts the master secret M: key = scrypt(password, salt16, N=2^17, r=8, p=1); AES-256-GCM, 12-byte IV. */
export async function encrypt(
  M: BytesLike,
  password: string,
  ctx: BackupContext,
  opts: EncryptOptions = {},
): Promise<Backup> {
  const m = new Uint8Array(toBytes(M, 32));
  if (password.length === 0) throw new Error("password must not be empty");
  const N = opts.N ?? SCRYPT_N;
  if (!isPow2(N)) throw new RangeError("N must be a power of two");
  const salt = new Uint8Array(16);
  const iv = new Uint8Array(12);
  globalThis.crypto.getRandomValues(salt);
  globalThis.crypto.getRandomValues(iv);
  const key = await deriveKey(password, salt, N, SCRYPT_R, SCRYPT_P, opts.onProgress);
  const ct = new Uint8Array(await subtle().encrypt({ name: "AES-GCM", iv }, key, m));
  m.fill(0);
  return {
    v: 1,
    kdf: "scrypt",
    N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    salt: toHex(salt),
    iv: toHex(iv),
    ct: toHex(ct),
    account: toHex(toBytes(ctx.account, 20)),
    chainId: ctx.chainId,
    vault: toHex(toBytes(ctx.vault, 20)),
  };
}

/** Decrypts a backup produced by `encrypt`. Throws DecryptError on a wrong password or tampering. */
export async function decrypt(
  backup: Backup,
  password: string,
  opts: { onProgress?: (fraction: number) => void } = {},
): Promise<Uint8Array> {
  if (backup.v !== 1 || backup.kdf !== "scrypt") throw new Error("unsupported backup format");
  // Bounds keep a hostile file from requesting unbounded memory or time.
  if (!isPow2(backup.N) || backup.N > 1 << 20) throw new RangeError("backup N out of range");
  if (!Number.isInteger(backup.r) || backup.r < 1 || backup.r > 32)
    throw new RangeError("backup r out of range");
  if (!Number.isInteger(backup.p) || backup.p < 1 || backup.p > 16)
    throw new RangeError("backup p out of range");
  const salt = toBytes(backup.salt, 16);
  const iv = new Uint8Array(toBytes(backup.iv, 12));
  const ct = new Uint8Array(toBytes(backup.ct, 48));
  const key = await deriveKey(password, salt, backup.N, backup.r, backup.p, opts.onProgress);
  let pt: ArrayBuffer;
  try {
    pt = await subtle().decrypt({ name: "AES-GCM", iv }, key, ct);
  } catch {
    throw new DecryptError();
  }
  return new Uint8Array(pt);
}

export const vault = { encrypt, decrypt } as const;
