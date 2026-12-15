import { buildTreeInWorker, type ProgressFn, type Seeds, type Tree } from "@sablehood/wots";

/**
 * Builds a tree in a fresh Web Worker and terminates it afterwards, so no seed stays in a worker's memory.
 * Browser only.
 */
export async function buildTreeOffThread(seeds: Seeds, onProgress?: ProgressFn): Promise<Tree> {
  const worker = new Worker(new URL("./tree.worker.ts", import.meta.url), { type: "module" });
  try {
    return await buildTreeInWorker(worker, seeds, onProgress);
  } finally {
    worker.terminate();
  }
}

/** Percent (0..100, whole) from a progress callback's counts. */
export const percent = (done: number, total: number) => (total > 0 ? Math.min(100, Math.floor((done * 100) / total)) : 0);

/**
 * A worker started up front and reused, for the offline screen: its script is fetched while the page loads,
 * so trees can be built after the network is switched off. Call `terminate` when the screen is left.
 */
export function createTreeWorker(): { build: (seeds: Seeds, onProgress?: ProgressFn) => Promise<Tree>; terminate: () => void } {
  const worker = new Worker(new URL("./tree.worker.ts", import.meta.url), { type: "module" });
  return { build: (seeds, onProgress) => buildTreeInWorker(worker, seeds, onProgress), terminate: () => worker.terminate() };
}
