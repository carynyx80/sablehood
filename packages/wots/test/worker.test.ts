import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildTreeInWorker,
  type BuildRequest,
  type WorkerLike,
  type WorkerResponse,
} from "../src/index.js";
import { type WotsKat, loadKat } from "./helpers.js";

// Runs src/worker.ts against a minimal stand-in for the worker global scope, bridged to a WorkerLike.
const kat = loadKat<WotsKat>("wots.json");
type G = Record<string, unknown>;
const g = globalThis as unknown as G;
const saved = { addEventListener: g.addEventListener, postMessage: g.postMessage };
let workerHandler: ((ev: { data: BuildRequest }) => void) | undefined;
const mainListeners = new Set<(ev: MessageEvent<WorkerResponse>) => void>();
const transfers: unknown[][] = [];

beforeAll(async () => {
  g.addEventListener = (_t: string, fn: (ev: { data: BuildRequest }) => void) => {
    workerHandler = fn;
  };
  g.postMessage = (msg: WorkerResponse, transfer?: unknown[]) => {
    transfers.push(transfer ?? []);
    for (const l of mainListeners) l({ data: msg } as MessageEvent<WorkerResponse>);
  };
  await import("../src/worker.js");
});
afterAll(() => {
  g.addEventListener = saved.addEventListener;
  g.postMessage = saved.postMessage;
});

const worker: WorkerLike = {
  postMessage: (msg) => queueMicrotask(() => workerHandler!({ data: msg })),
  addEventListener: (_t, fn) => mainListeners.add(fn),
  removeEventListener: (_t, fn) => mainListeners.delete(fn),
};

describe("worker", () => {
  it("builds the KAT tree with monotone progress and transfers the node buffer", async () => {
    const t = kat.trees[5]!;
    const progress: number[] = [];
    const tree = await buildTreeInWorker(
      worker,
      { skSeed: t.skSeed, pubSeed: t.pubSeed },
      (done, total) => {
        progress.push(done / total);
      },
    );
    expect(tree.root).toBe(t.root);
    expect(tree.merkleRoot).toBe(t.merkleRoot);
    expect(progress.length).toBeGreaterThan(50);
    expect(progress.length).toBeLessThanOrEqual(102);
    for (let i = 1; i < progress.length; i++)
      expect(progress[i]!).toBeGreaterThan(progress[i - 1]!);
    expect(progress[progress.length - 1]).toBe(1);
    expect(transfers.some((x) => x.length === 1)).toBe(true);
    expect(mainListeners.size).toBe(0);
  });
  it("reports errors", async () => {
    await expect(buildTreeInWorker(worker, { skSeed: "0x00", pubSeed: "0x00" })).rejects.toThrow(
      /32 bytes/,
    );
  });
});
