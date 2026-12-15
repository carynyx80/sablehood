// Web Worker that builds a WOTS+ key tree off the main thread (protocol: @sablehood/wots worker-protocol).
// The handler lives in this entry module: @sablehood/wots is marked side-effect free, so a bare
// `import "@sablehood/wots/worker"` is dropped by the bundler and the worker would never answer.
import { buildTree, type BuildRequest, type WorkerResponse } from "@sablehood/wots";

interface WorkerScope {
  addEventListener(type: "message", fn: (ev: MessageEvent<BuildRequest>) => void): void;
  postMessage(msg: WorkerResponse, transfer?: Transferable[]): void;
}

const scope = globalThis as unknown as WorkerScope;
/** At most one progress message per 1 % step. */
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
    scope.postMessage({ type: "error", id: req.id, message: e instanceof Error ? e.message : String(e) });
  }
});
