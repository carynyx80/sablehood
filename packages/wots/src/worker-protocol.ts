import type { Seeds } from "./seeds.js";
import type { Tree } from "./tree.js";

export interface BuildRequest {
  type: "build";
  id: number;
  seeds: Seeds;
}
export type WorkerResponse =
  | { type: "progress"; id: number; done: number; total: number }
  | { type: "done"; id: number; tree: Tree }
  | { type: "error"; id: number; message: string };
