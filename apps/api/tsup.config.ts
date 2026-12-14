import { defineConfig } from "tsup";

// Workspace packages that ship TypeScript sources are bundled; everything else stays an external import.
export default defineConfig({
  entry: { main: "src/main.ts" },
  format: ["esm"],
  platform: "node",
  target: "node22",
  sourcemap: true,
  clean: true,
  noExternal: [/^@sablehold\/(config|abi|indexer|btc-watcher|reserves)(\/|$)/],
  // test-only in-process Postgres: never part of a service bundle
  external: [/^@electric-sql\//],
});
