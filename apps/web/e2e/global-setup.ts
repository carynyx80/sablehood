import type { FullConfig } from "@playwright/test";

export default function globalSetup(config: FullConfig) {
  for (const p of config.projects) console.log(`[e2e] ${p.name}: ${String(p.metadata?.engine ?? p.use.browserName ?? "chromium")}`);
}
