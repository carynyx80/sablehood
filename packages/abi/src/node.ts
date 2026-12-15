// Node-only deployments loader. Returns null when no deployments exist for the chain (nothing deployed);
// throws DeploymentsError when a file exists but is malformed (never silently ignored).
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseDeployments, DeploymentsError, type Deployments } from "./deployments";

export interface LoadOptions {
  /**
   * Value of the DEPLOYMENTS_JSON env var: either inline JSON (starts with "{") or a path to a file.
   * Takes precedence over `dir`.
   */
  json?: string | undefined;
  /** Directory holding `<chainId>.json`. Default: the first `deployments/` found walking up from cwd. */
  dir?: string | undefined;
}

function findDeploymentsDir(start: string): string | null {
  let cur = resolve(start);
  for (;;) {
    const candidate = join(cur, "deployments");
    if (existsSync(candidate)) return candidate;
    const parent = resolve(cur, "..");
    if (parent === cur) return null;
    cur = parent;
  }
}

export function loadDeployments(chainId: number, opts: LoadOptions = {}): Deployments | null {
  const json = opts.json?.trim();
  if (json) {
    if (json.startsWith("{")) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(json);
      } catch (e) {
        throw new DeploymentsError(`DEPLOYMENTS_JSON is not valid JSON: ${(e as Error).message}`);
      }
      return parseDeployments(parsed, chainId);
    }
    if (!existsSync(json)) return null;
    return parseFile(json, chainId);
  }
  const dir = opts.dir ?? findDeploymentsDir(process.cwd());
  if (!dir) return null;
  const file = join(dir, `${chainId}.json`);
  if (!existsSync(file)) return null;
  return parseFile(file, chainId);
}

function parseFile(file: string, chainId: number): Deployments {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    throw new DeploymentsError(`${file}: ${(e as Error).message}`);
  }
  return parseDeployments(parsed, chainId);
}

export { DeploymentsError };
