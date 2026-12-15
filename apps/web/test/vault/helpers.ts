import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { ReadSource } from "@/lib/dualRead";

export const repoFile = (rel: string) => fileURLToPath(new URL(`../../../../${rel}`, import.meta.url));
export const loadKat = <T>(name: string): T => JSON.parse(readFileSync(repoFile(`kat/${name}`), "utf8")) as T;

/** In-memory key-value store with the Storage methods the vault libs use. */
export class MemStore {
  readonly m = new Map<string, string>();
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, String(v));
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
}

/** A read source whose client answers readContract by function name (test double, test files only). */
export function fakeSource<C extends object>(label: string, head: bigint, client: C): ReadSource & { client: C & { getBlockNumber(): Promise<bigint> } } {
  return { label, url: `memory://${label}`, client: { ...client, getBlockNumber: async () => head } };
}
