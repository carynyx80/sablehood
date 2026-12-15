// Builds the workspace libraries that ship compiled output (`dist/`) and that the web app imports, when
// their build is missing or older than their sources. `pnpm --filter @sablehood/web <script>` then works
// on a fresh clone without a separate turbo build. Packages that export TypeScript sources directly
// (config, abi, reserves/root) are compiled by Next through `transpilePackages` and need nothing here.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const PACKAGES = ["packages/btc"];

const newest = (dir) =>
  readdirSync(dir).reduce((m, n) => {
    const p = join(dir, n);
    const s = statSync(p);
    return Math.max(m, s.isDirectory() ? newest(p) : s.mtimeMs);
  }, 0);

for (const rel of PACKAGES) {
  const dir = join(root, rel);
  const entry = join(dir, "dist", "index.js");
  if (existsSync(entry) && statSync(entry).mtimeMs >= newest(join(dir, "src"))) continue;
  execFileSync("pnpm", ["exec", "tsc", "-p", "tsconfig.build.json"], { cwd: dir, stdio: "inherit" });
  console.log(`build-deps: built ${rel}`);
}
