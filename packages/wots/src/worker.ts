/**
 * Web Worker entry: builds a WOTS+ tree off the main thread and reports real progress.
 *
 *   const worker = new Worker(new URL("@sablehood/wots/worker", import.meta.url), { type: "module" });
 *   const tree = await buildTreeInWorker(worker, seeds, (done, total) => ...);
 *
 * Protocol: see worker-protocol.ts. The 65,504-byte node buffer is transferred, not copied.
 */
import { buildTree } from "./tree.js";
import type { BuildRequest, WorkerResponse } from "./worker-protocol.js";

interface WorkerScope {
  addEventListener(type: "message", fn: (ev: MessageEvent<BuildRequest>) => void): void;
  postMessage(msg: WorkerResponse, transfer?: Transferable[]): void;
}

const scope = globalThis as unknown as WorkerScope;
/** Leaf-granular progress is ~1,000 messages; send at most one per 1% step. */
const STEP = 0.01;

scope.addEventListener("message", (ev) => {
  const req = ev.data;
  if (!req || req.type !== "build") return;
  try {
    let last = -1;
    const tree = buildTree(req.seeds, (done, total) => {
      const f = done / total;
      if (f - last >= STEP || done === total) {
        last = f;
        scope.postMessage({ type: "progress", id: req.id, done, total });
      }
    });
    scope.postMessage({ type: "done", id: req.id, tree }, [tree.nodes.buffer]);
  } catch (e) {
    scope.postMessage({
      type: "error",
      id: req.id,
      message: e instanceof Error ? e.message : String(e),
    });
  }
});
