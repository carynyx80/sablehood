import { notFound } from "next/navigation";
import { env } from "./env";

export type Stage = 1 | 2 | 3;

/** Gate for a route: the stage it ships in, or "token" for routes that need NEXT_PUBLIC_TOKEN_ADDRESS. */
export type Gate = Stage | "token";

export interface StageContext {
  stage: Stage;
  tokenAddress?: string | undefined;
}

/** First path segment → gate. Anything not listed is stage 1. */
export const ROUTE_GATES: Record<string, Gate> = {
  vault: 1,
  spot: 1,
  launch: 1,
  scan: 1,
  proof: 1,
  offline: 1,
  contracts: 1,
  status: 1,
  portfolio: 1,
  docs: 1,
  guides: 1,
  answers: 1,
  legal: 1,
  govern: 1,
  bridge: 2,
  reserves: 2,
  trade: 3,
  pool: 3,
  stake: "token",
};

export const currentStage: StageContext = { stage: env.NEXT_PUBLIC_STAGE, tokenAddress: env.NEXT_PUBLIC_TOKEN_ADDRESS };

export function gateOpen(gate: Gate, ctx: StageContext = currentStage): boolean {
  if (gate === "token") return Boolean(ctx.tokenAddress);
  return ctx.stage >= gate;
}

export function gateForPath(pathname: string): Gate {
  const first = pathname.split("?")[0]!.split("/").filter(Boolean)[0];
  if (!first) return 1;
  return ROUTE_GATES[first] ?? 1;
}

export function routeEnabled(pathname: string, ctx: StageContext = currentStage): boolean {
  return gateOpen(gateForPath(pathname), ctx);
}

/**
 * Routes served at every stage. Above their gate, or while their contracts are not deployed on the active chain,
 * they render a product preview with no figures instead of a 404 (see lib/products.ts).
 */
export const PREVIEW_ROUTES: readonly string[] = ["bridge", "trade", "pool"];

export function routeServed(pathname: string, ctx: StageContext = currentStage): boolean {
  const first = pathname.split("?")[0]!.split("/").filter(Boolean)[0];
  return (first !== undefined && PREVIEW_ROUTES.includes(first)) || routeEnabled(pathname, ctx);
}

/** Call at the top of a gated page or layout. Renders the 404 page when the gate is closed. */
export function requireGate(gate: Gate, ctx: StageContext = currentStage): void {
  if (!gateOpen(gate, ctx)) notFound();
}
