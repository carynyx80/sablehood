// Oracle reads for display (section 5.2 "Prices in sats"). Only verified feed addresses are ever read.
import { MARKETS, STOCK_TOKENS, type TokenConfig } from "@/config";
import { usdToSats } from "./format";

export const aggregatorAbi = [
  {
    type: "function",
    name: "latestRoundData",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "roundId", type: "uint80" },
      { name: "answer", type: "int256" },
      { name: "startedAt", type: "uint256" },
      { name: "updatedAt", type: "uint256" },
      { name: "answeredInRound", type: "uint80" },
    ],
  },
  { type: "function", name: "decimals", stateMutability: "view", inputs: [], outputs: [{ type: "uint8" }] },
] as const;

export interface Round {
  answer: bigint;
  decimals: number;
  updatedAt: number;
}

export interface BoardInputs {
  btcFeed: `0x${string}` | null;
  tokens: (TokenConfig & { usdFeed: NonNullable<TokenConfig["usdFeed"]> })[];
  blockers: string[];
}

/** Which feeds the board may read on this chain; blockers list the V-items still open. */
export function boardInputs(chainId: number): BoardInputs {
  const btc = (MARKETS[chainId] ?? []).find((m) => m.id === "BTC-USD")?.primaryFeed ?? null;
  const btcFeed = btc?.verified ? btc.value : null;
  const tokens = (STOCK_TOKENS[chainId] ?? []).filter(
    (t): t is BoardInputs["tokens"][number] => t.address.verified && !!t.usdFeed?.verified,
  );
  const blockers: string[] = [];
  if (!btcFeed) blockers.push("V13");
  if ((STOCK_TOKENS[chainId] ?? []).length === 0) blockers.push("V5");
  if (tokens.length === 0) blockers.push("V6");
  return { btcFeed, tokens, blockers };
}

/** A round is usable when positive and answered in its own round. Staleness is judged by the caller. */
export function validRound(r: { answer: bigint; roundId: bigint; answeredInRound: bigint }): boolean {
  return r.answer > 0n && r.answeredInRound >= r.roundId;
}

/** Stock price in sats per whole token, from a stock USD round and a BTC/USD round. */
export function satsPerToken(stock: Round, btc: Round): bigint {
  const scale = (x: Round, to: number) =>
    to >= x.decimals ? x.answer * 10n ** BigInt(to - x.decimals) : x.answer / 10n ** BigInt(x.decimals - to);
  const d = Math.max(stock.decimals, btc.decimals);
  return usdToSats(scale(stock, d), scale(btc, d));
}
