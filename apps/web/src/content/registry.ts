import type { ComponentType } from "react";

// Static import map so every MDX page is bundled and statically rendered.
type Loader = () => Promise<{ default: ComponentType }>;

export const DOC_CONTENT: Record<string, Loader> = {
  "threat-model": () => import("./docs/threat-model.mdx"),
  trust: () => import("./docs/trust.mdx"),
  signature: () => import("./docs/signature.mdx"),
  vault: () => import("./docs/vault.mdx"),
  verify: () => import("./docs/verify.mdx"),
  governance: () => import("./docs/governance.mdx"),
  bridge: () => import("./docs/bridge.mdx"),
  reserves: () => import("./docs/reserves.mdx"),
  "perps-math": () => import("./docs/perps-math.mdx"),
  "oracle-and-circuit-breakers": () => import("./docs/oracle-and-circuit-breakers.mdx"),
  funding: () => import("./docs/funding.mdx"),
  liquidations: () => import("./docs/liquidations.mdx"),
  pool: () => import("./docs/pool.mdx"),
  "margin-quantum-mode": () => import("./docs/margin-quantum-mode.mdx"),
};

export const GUIDE_CONTENT: Record<string, Loader> = {
  "open-a-vault": () => import("./guides/open-a-vault.mdx"),
  "swap-a-stock": () => import("./guides/swap-a-stock.mdx"),
  "verify-the-build": () => import("./guides/verify-the-build.mdx"),
  "deposit-btc": () => import("./guides/deposit-btc.mdx"),
  "withdraw-btc": () => import("./guides/withdraw-btc.mdx"),
  "check-reserves": () => import("./guides/check-reserves.mdx"),
  "open-a-trade": () => import("./guides/open-a-trade.mdx"),
  "provide-liquidity": () => import("./guides/provide-liquidity.mdx"),
  "turn-on-quantum-mode": () => import("./guides/turn-on-quantum-mode.mdx"),
  "run-a-keeper": () => import("./guides/run-a-keeper.mdx"),
};
