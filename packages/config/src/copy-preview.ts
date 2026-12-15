// UI copy for the product previews at /bridge, /trade and /pool: what each part does, how it works and what it
// trusts, shown on any network where its contracts are not deployed yet. Written fresh. Calm, precise, short
// sentences. No figures except the bounded design defaults in risk.ts, always labelled as defaults.
import { brand } from "./brand";
import { risk } from "./risk";

const SATS = brand.satsToken.symbol;
const LP = brand.lpToken.symbol;
const M = risk.bridge.custodyThreshold.m;
const K = risk.bridge.custodyThreshold.n;
const pct = (bps: number) => `${bps / 100}%`;
const hours = (sec: number) => `${sec / 3600} hours`;
const days = (sec: number) => `${sec / 86_400} days`;
const btcAmount = (sats: number) => `${(sats / 1e8).toLocaleString("en-US", { maximumFractionDigits: 8 })} BTC`;

export type PreviewKey = "bridge" | "trade" | "pool";

export interface PreviewStep {
  title: string;
  body: string;
}

export interface PreviewProductCopy {
  name: string;
  headline: string;
  lead: string;
  points: { title: string; body: string }[];
  steps: PreviewStep[];
  risks: { title: string; body: string }[];
  params: { label: string; value: string }[];
  docs: string[];
  sketch: {
    title: string;
    rows: string[];
    action: string;
  };
}

export const previewCopy = {
  eyebrow: (chain: string) => `Coming to ${chain}`,
  status: {
    notLive: (chain: string) => `Not live on ${chain}`,
    deployed: (n: number, total: number) => `${n} of ${total} contracts deployed`,
    body: (chain: string) =>
      `The contracts for this part are not deployed on ${chain} yet. This page explains what it will do. The working screen replaces it here once they are, with every figure read from chain.`,
  },
  readDocs: "Read the docs",
  seeLive: "Launch a token, live now",
  whatTitle: "What it does",
  howTitle: "How it works",
  howStep: (n: number) => `Step ${n}`,
  trustTitle: "What you are trusting",
  trustLead: "Read these before using it. They are the parts no code can remove.",
  paramsTitle: "Design defaults",
  paramsNote: "Defaults in this build, each bounded on chain. The live values are read from the contracts once they are deployed.",
  contractsTitle: "Contracts it needs",
  contractsNote: (chain: string) => `Checked against the deployment recorded for ${chain} in this build.`,
  contractDeployed: "Deployed",
  contractPending: "Not deployed",
  docsTitle: "Read more",
  sketchLabel: "Interface preview",
  sketchNote: "Inputs open when the contracts are deployed. Nothing here is a live figure.",
  empty: "—",
  long: "Long",
  short: "Short",
  products: {
    bridge: {
      name: "Bridge",
      headline: "Real Bitcoin in, sats out, on chain.",
      lead: `Send BTC to your own deposit address. Once Bitcoin has confirmed it, the contracts mint ${SATS}, one per satoshi. Burn them to get BTC back.`,
      points: [
        {
          title: "An address you can check",
          body: "Each account gets its own deposit address, derived from published keys. Your browser derives it again and refuses to show one that does not match the chain.",
        },
        {
          title: "Minting proven against Bitcoin",
          body: `${SATS} are minted only for a payment proven on chain: block headers with enough work, a Merkle proof and enough confirmations. Each output mints once.`,
        },
        {
          title: "Withdrawals in public",
          body: "Burn sats and name a Bitcoin address and a fee cap. Every request and every payout is recorded on chain, so a late payout is visible to anyone.",
        },
        {
          title: "Reserves checked on every mint",
          body: "Attested reserves are compared with supply each time sats are minted. When they fall short, or a payout is overdue, minting stops by itself.",
        },
      ],
      steps: [
        { title: "Send BTC", body: "Pay your deposit address from any Bitcoin wallet." },
        {
          title: "Confirmations checked",
          body: `The relay follows Bitcoin block headers. After ${risk.bridge.minConf.value} confirmations by default, the payment is proven with a Merkle proof.`,
        },
        { title: `${SATS} minted`, body: "Sats arrive in your wallet on chain, one per satoshi, within the caps." },
      ],
      risks: [
        {
          title: `Custodial, ${M}-of-${K}`,
          body: `Deposited BTC sits in a ${M}-of-${K} multisig, each key held by a separate person. If ${M} of them collude or are compromised, it can be stolen. Nothing on chain can stop that.`,
        },
        {
          title: "Payouts can be slow",
          body: "The contracts make a late or missing payout visible and stop minting. They cannot force the custodians to pay.",
        },
        {
          title: "It can be paused",
          body: "A pause guardian can stop minting and new withdrawal requests. It cannot touch balances or cancel pending withdrawals, and a pause expires by itself.",
        },
      ],
      params: [
        { label: "Custody", value: `${M}-of-${K} multisig` },
        { label: "Confirmations", value: `${risk.bridge.minConf.value} blocks` },
        { label: "Per-deposit cap", value: btcAmount(risk.bridge.perDepositCapSats.value) },
        { label: "Rolling 24-hour mint limit", value: btcAmount(risk.bridge.mintLimitPer24hSats.value) },
        { label: "Payout deadline", value: hours(risk.bridge.payoutSlaSec.value) },
        { label: "Pause expires after", value: days(risk.bridge.pauseExpirySec.value) },
      ],
      docs: ["bridge", "reserves", "trust"],
      sketch: {
        title: "Deposit",
        rows: ["Your deposit address", "Confirmations", `${SATS} to mint`],
        action: "Get a deposit address",
      },
    },
    trade: {
      name: "Trade",
      headline: "Long or short, with your P&L in sats.",
      lead: "Perpetuals on BTC and Stock Tokens, margined in sats. Profit and loss settle in sats, so you keep your BTC exposure while you trade.",
      points: [
        {
          title: "Sats as margin",
          body: `Deposit ${SATS} as collateral. Every fee, profit and loss is counted in whole sats, and every rounding goes toward the pool.`,
        },
        {
          title: "BTC and Stock Tokens",
          body: "A BTC-USD market, and Stock Token markets priced against BTC, so a stock long gains when the stock rises against Bitcoin.",
        },
        {
          title: "Two-step orders",
          body: "You request an order, then a keeper executes it only with an oracle round newer than your request. Nobody trades on a price before it lands.",
        },
        {
          title: "Close-only before a doubtful price",
          body: "Two price sources, staleness checks, market hours and circuit breakers. When a check fails, the market goes close-only or freezes.",
        },
      ],
      steps: [
        { title: "Deposit sats", body: "Move sats into your margin account. They stay yours until a position uses them." },
        { title: "Open long or short", body: "Pick a market, size and leverage, and an acceptable price. The ticket shows the liquidation price first." },
        { title: "P&L in sats", body: "Close when you choose, even in a close-only market. The result lands in your margin account, in sats." },
      ],
      risks: [
        {
          title: "You can lose all collateral",
          body: "Leverage magnifies both directions. A position is liquidated when its equity falls below the maintenance margin.",
        },
        {
          title: "BTC-USD longs carry double exposure",
          body: "With sats as collateral, both the margin and the position rise and fall with BTC. The ticket says so before you sign.",
        },
        {
          title: "Prices come from oracles",
          body: "If both price sources are wrong in the same way, positions settle at that price. Gaps can jump past a liquidation price.",
        },
      ],
      params: [
        { label: "Max leverage, BTC", value: `${risk.perps.maxLeverageX.btc.value}×` },
        { label: "Max leverage, stocks", value: `${risk.perps.maxLeverageX.stock.value}×` },
        { label: "Trading fee, BTC", value: pct(risk.perps.feeBps.btc.value) },
        { label: "Trading fee, stocks", value: pct(risk.perps.feeBps.stock.value) },
        { label: "Maintenance margin, BTC", value: pct(risk.perps.mmrBps.btc.value) },
        { label: "Max profit", value: `${risk.perps.maxProfitMultiple.value}× collateral` },
      ],
      docs: ["perps-math", "liquidations", "oracle-and-circuit-breakers", "funding"],
      sketch: {
        title: "Order ticket",
        rows: ["Market", "Collateral (sats)", "Leverage", "Liquidation price"],
        action: "Request order",
      },
    },
    pool: {
      name: "Provide",
      headline: "Be the other side of every trade.",
      lead: `Supply sats to the pool that takes the other side of every perps trade. You receive ${LP} shares, earn the pool's share of fees, and take its losses when traders win.`,
      points: [
        {
          title: "Shares at net asset value",
          body: `Deposit sats and receive ${LP} at the pool's current value: assets plus open trader losses, minus open trader gains up to their caps.`,
        },
        {
          title: "A share of every fee",
          body: `Trading fees are split: ${pct(risk.perps.feeSplitBps.lp)} to the pool, ${pct(risk.perps.feeSplitBps.insurance)} to its insurance tranche and the rest to the protocol, by default.`,
        },
        {
          title: "Solvent by construction",
          body: "Each position's maximum payout is reserved when it opens. Opening is refused past the utilisation cap, so every capped profit can be paid.",
        },
        {
          title: "History, never a forecast",
          body: "The pool screen shows realised history only: fees, funding, trader results and bad debt, by period, from chain events. No forward-looking rate.",
        },
      ],
      steps: [
        { title: "Supply sats", body: `Deposit sats and receive ${LP} shares at the current net asset value.` },
        { title: "Take the other side", body: "The pool backs every position. Fees and trader losses flow in; trader profits flow out." },
        {
          title: "Queue to withdraw",
          body: `Request a withdrawal. It becomes claimable after a ${hours(risk.perps.lpCooldownSec.value)} cooldown by default, at the value then.`,
        },
      ],
      risks: [
        {
          title: "When traders win, the pool loses",
          body: "Your share falls when traders are in profit. Fees do not always cover it.",
        },
        {
          title: "Bad debt",
          body: "Gaps and failed liquidations can leave a shortfall. It is absorbed by the insurance tranche first, then by pool assets.",
        },
        {
          title: "Withdrawals wait",
          body: "The cooldown stops anyone leaving just ahead of known losses, including you. Losses can accrue while you wait.",
        },
      ],
      params: [
        { label: "Withdrawal cooldown", value: hours(risk.perps.lpCooldownSec.value) },
        { label: "Utilisation cap", value: pct(risk.perps.maxUtilisationBps.value) },
        { label: "Fee share to the pool", value: pct(risk.perps.feeSplitBps.lp) },
        { label: "Fee share to insurance", value: pct(risk.perps.feeSplitBps.insurance) },
      ],
      docs: ["pool", "liquidations", "perps-math"],
      sketch: {
        title: "Supply",
        rows: ["Amount (sats)", `${LP} you receive`, "Claimable after"],
        action: "Supply sats",
      },
    },
  } satisfies Record<PreviewKey, PreviewProductCopy>,
} as const;
