import type { Seeds } from "./seeds.js";
import type { ProgressFn, Tree } from "./tree.js";
import type { BuildRequest, WorkerResponse } from "./worker-protocol.js";

/** The subset of the Worker API used here (browser Worker, or a compatible adapter). */
export interface WorkerLike {
  postMessage(msg: BuildRequest): void;
  addEventListener(type: "message", fn: (ev: MessageEvent<WorkerResponse>) => void): void;
  removeEventListener(type: "message", fn: (ev: MessageEvent<WorkerResponse>) => void): void;
}

let nextId = 1;

/** Builds a tree in a worker started from `@sablehood/wots/worker`; resolves with the finished tree. */
export function buildTreeInWorker(
  worker: WorkerLike,
  seeds: Seeds,
  onProgress?: ProgressFn,
): Promise<Tree> {
  const id = nextId++;
  return new Promise<Tree>((resolve, reject) => {
    const onMessage = (ev: MessageEvent<WorkerResponse>): void => {
      const msg = ev.data;
      if (!msg || msg.id !== id) return;
      if (msg.type === "progress") {
        onProgress?.(msg.done, msg.total);
        return;
      }
      worker.removeEventListener("message", onMessage);
      if (msg.type === "done") resolve(msg.tree);
      else reject(new Error(msg.message));
    };
    worker.addEventListener("message", onMessage);
    worker.postMessage({
      type: "build",
      id,
      seeds: { skSeed: seeds.skSeed, pubSeed: seeds.pubSeed },
    });
  });
}
