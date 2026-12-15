// Web Worker: builds a WOTS+ tree off the main thread (Q5.9) with the @sablehood/wots builder and reports
// progress at most once per percent. Same message protocol as @sablehood/wots/worker.
import { buildTree, type BuildRequest, type WorkerResponse } from "@sablehood/wots";

const scope = globalThis as unknown as {
  addEventListener(type: "message", fn: (ev: MessageEvent<BuildRequest>) => void): void;
  postMessage(msg: WorkerResponse, transfer?: Transferable[]): void;
};

scope.addEventListener("message", (ev) => {
  const req = ev.data;
  if (!req || req.type !== "build") return;
  try {
    let last = -1;
    const tree = buildTree(req.seeds, (done, total) => {
      const f = done / total;
      if (f - last >= 0.01 || done === total) {
        last = f;
        scope.postMessage({ type: "progress", id: req.id, done, total });
      }
    });
    scope.postMessage({ type: "done", id: req.id, tree }, [tree.nodes.buffer]);
  } catch (e) {
    scope.postMessage({ type: "error", id: req.id, message: e instanceof Error ? e.message : String(e) });
  }
});
