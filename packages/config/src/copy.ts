// Long-form UI copy. Written fresh. Calm, precise, short sentences. No profit talk.
// Every user-visible string in apps/web lives here or in MDX content.
import { brand } from "./brand";

const N = brand.name;
const SATS = brand.satsToken.symbol;

export type StageTag = 1 | 2 | 3;

export const copy = {
  badges: {
    audited: "Audit report",
    custodialBridge: "Custodial bridge",
    custodialBridgeTitle: "Deposited BTC is held by a 2-of-3 custodian signer set. The contracts limit and expose that trust; they do not remove it.",
    unverified: "Unverified",
    verified: "Verified",
    labelledExample: "Example",
    simulation: "Simulation",
    notLive: "Not live in this build",
  },
  hero: {
    title: brand.tagline,
    sub: `${N} keeps Bitcoin working on ${brand.chain.name}. Withdrawals from the vault need your wallet and a one-time hash key.`,
    kicker: `Bitcoin, held on ${brand.chain.name}`,
    primary: "Open the vault",
    secondary: "Read how it works",
    scan: "Check if your key is exposed",
  },

  nav: {
    home: "Home",
    trade: "Trade",
    spot: "Spot",
    pool: "Provide",
    bridge: "Bridge",
    vault: "Vault",
    portfolio: "Portfolio",
    reserves: "Reserves",
    scan: "Scan",
    proof: "Proof",
    offline: "Offline verifier",
    contracts: "Contracts",
    status: "Status",
    docs: "Docs",
    guides: "Guides",
    answers: "Answers",
    legal: "Legal",
    stake: "Stake",
    more: "More",
    soon: "Soon",
    openApp: "Open app",
    primaryLabel: "Primary",
    groups: { launch: "Launchpad", markets: "Markets", hold: "Hold", verify: "Verify", learn: "Learn" },
  },

  shell: {
    skipToContent: "Skip to content",
    collapse: "Collapse sidebar",
    expand: "Expand sidebar",
    shortcutHint: "Press [ to toggle",
    soundOn: "Sound on",
    soundOff: "Sound off",
    sound: "Sound",
    replayIntro: "Replay intro",
    menu: "Menu",
    close: "Close",
    dragToClose: "Drag down to close",
    chainLabel: "Network",
    chainConfigUnverified: "Network settings not yet verified",
    chainConfigVerified: "Network settings verified",
    footerNote: "Nothing here is investment advice.",
    homeLink: `${N} home`,
  },

  wallet: {
    connect: "Connect wallet",
    wrongNetwork: "Wrong network",
    switchTo: (name: string) => `Switch to ${name}`,
    account: "Account",
    disconnect: "Disconnect",
    connectPrompt: "Connect a wallet to see balances on this network.",
  },

  intro: {
    region: "Introduction",
    exampleLabel: "Example · Bitcoin genesis block header, height 0",
    liveLabel: (height: number) => `Bitcoin block header · height ${height.toLocaleString("en-US")}`,
    fields: { version: "version", prev: "prev", merkle: "merkle", time: "time", bits: "bits", nonce: "nonce" },
    headerTitle: "80-byte header",
    hashLabel: "sha256d",
    hashNote: "Double SHA-256 of the header above: the block's hash.",
    boot: [
      { k: "network", v: brand.chain.name },
      { k: "unit", v: "BTC · 1 BTC = 100,000,000 sats" },
      { k: "launch", v: "paired with cbBTC" },
      { k: "vault", v: "wallet + one-time WOTS+ key" },
    ],
    pillars: ["Launch", "Hold", "Trade"],
    steps: ["Header", "Hash", "Mark", "Enter"],
    enter: "Enter",
    enterHint: "Press Enter",
    skip: "Skip",
    soundOn: "Sound on",
    soundOff: "Sound off",
    soundHint: "Sound starts only when you enter. Turn it off here or later in the menu.",
  },

  landing: {
    facts: [
      { value: "1,024", label: "one-time hash keys in every vault tree" },
      { value: "2", label: "signatures on every withdrawal: wallet and hash key" },
      { value: "14 days", label: "of public waiting on a wallet-only exit" },
    ],
    how: {
      eyebrow: "How it works",
      title: "Three steps, each one you can check.",
      steps: [
        {
          title: "Make a key tree",
          body: "Your browser derives 1,024 one-time hash keys from 24 words. The encrypted key stays in this browser unless you download a backup.",
        },
        {
          title: "Register the root",
          body: "One transaction binds the tree's root to your wallet address. A root can be registered by one account, once.",
        },
        {
          title: "Move with both",
          body: "Withdrawals need your wallet signature and one unused hash key. Each key signs once, then it is burned for good.",
        },
      ],
      cta: "Open the vault",
    },
    hold: {
      eyebrow: "The hold",
      title: "A wallet key alone gets one slow, visible move.",
      body: [
        "The vault asks for two signatures to move anything: your wallet, and a one-time hash key from a tree of 1,024.",
        "A wallet-only exit exists for when the key file is lost. It waits 14 days in public, and anyone holding one unused key can cancel it.",
      ],
      toyTitle: "Burn a key",
      toyLabel: "Simulation on a 16-key demo tree. No chain, no funds.",
      toyHint: "Select a key to sign with it. A burned key refuses to sign again.",
      toyUsed: (used: number, total: number) => `${used} of ${total} keys used`,
      toyRefused: "Refused. That key already signed once; signing again would leak enough to forge.",
      toySigned: (leaf: number) => `Key ${leaf} signed one message and is now burned.`,
      toyReset: "Reset demo tree",
      toyKeyLabel: (leaf: number, burned: boolean) => `Key ${leaf}${burned ? ", burned" : ""}`,
      cta: "How the vault works",
    },
    locks: {
      eyebrow: "Two locks, two kinds of maths",
      title: "A curve key and a hash key fail in unrelated ways.",
      curveTitle: "Curve signature (ECDSA)",
      curveBody: "Your everyday wallet key. Its safety rests on elliptic-curve discrete logarithms, which a large enough quantum computer could solve.",
      hashTitle: "Hash signature (WOTS+)",
      hashBody: "A one-time key built only from Keccak-256 chains. Breaking it means breaking the hash function itself, a problem quantum computers are not known to solve efficiently.",
      bothTitle: "Both, every time",
      bothBody: "Withdrawals and key rotations need both. Stealing one kind of key is not enough.",
      label: "Illustration",
      cta: "Read the signature notes",
    },
    board: {
      eyebrow: "Stocks, priced in sats",
      title: "Every Stock Token, shown in sats.",
      body: "Prices come from on-chain oracle feeds, converted with a BTC/USD feed. Nothing on this board is typed in by hand.",
      emptyTitle: "Price feeds not yet verified",
      emptyBody: "The Stock Token allowlist and the BTC/USD feed must be checked against official sources before any price is shown here. Until then the board stays empty.",
      vItems: "Pending checks: V5 (Stock Token list), V6 (stock feeds), V13 (BTC/USD feed).",
      cta: "Open the spot desk",
    },
    bridge: {
      eyebrow: "BTC in, sats out",
      title: "Bitcoin payments, proven on chain before a single sat is minted.",
      body: "Deposits are checked against Bitcoin block headers with Merkle proofs. One unit is one satoshi. The BTC itself sits with a custodian signer set, and the page says so.",
      cta: "How the bridge works",
    },
    pool: {
      eyebrow: "Trade against the pool",
      title: "Perpetuals margined in sats, with an open pool on the other side.",
      body: "When traders win, the pool loses. Profits are capped and reserved when a position opens, so the pool can always pay what it owes.",
      cta: "Read the perps maths",
    },
    trust: {
      eyebrow: "Trust, written down",
      title: "Who can take your money, and what limits them.",
      cta: "Read the full trust model",
    },
    cta: {
      title: "Start with what you can check.",
      body: "Run the signature vectors in your browser, scan an address for key exposure, or read the trust model end to end.",
      proof: "Run the proof",
      scan: "Scan an address",
      docs: "Read the docs",
    },
  },

  trust: {
    columns: ["Part", "Who can take your money", "How it is limited"],
    rows: [
      {
        part: "Vault",
        who: "Nobody without your one-time key. With only your wallet key: one exit, after 14 visible days.",
        limit: "No admin, no pause, no fee. Used keys are refused forever. An executed exit closes the account.",
      },
      {
        part: "Sats (bridge)",
        who: "The custodian signer set holding the BTC (2-of-3 by default).",
        limit: "Per-deposit cap, rolling mint limit, global supply cap, published reserve addresses, an on-chain reserve check that halts minting, pause, payout deadlines, a permanent badge.",
      },
      {
        part: "Pool and perps",
        who: "Bad oracle data, bad risk parameters, contract bugs.",
        limit: "Two oracle sources with a deviation check, staleness, market-hours and sequencer checks, circuit breakers, profit caps reserved at open, open-interest caps, bounded parameters behind a timelock.",
      },
      {
        part: "Admin",
        who: "The governor.",
        limit: "Can change bounded risk parameters, pause new risk and swap oracle adapters only, each behind a multisig, a guardian hash signature and a 48-hour timelock. Can never move user balances.",
      },
    ],
  },

  notDeployed: {
    title: "Not deployed on this network yet",
    body: (chain: string) => `No contract deployment is recorded for ${chain} in this build. This screen shows live state once one is.`,
    contracts: "Contracts this screen reads",
    noFake: "No sample figures are shown in its place.",
  },

  seams: {
    vault: {
      title: "Vault",
      lead: "Deposit, withdraw with your wallet and a one-time key, rotate keys, and watch for exits.",
      flows: ["Create or restore a key tree", "Deposit", "Withdraw with a one-time key", "Signed, not confirmed", "Rotate", "Wallet-only exit", "Cancel an exit", "Key meter"],
    },
    proof: {
      title: "Proof",
      lead: "Run the 28 signature vectors against the deployed verifier in your browser, and compare code hashes with the published build.",
      flows: ["28 WOTS+ vectors via eth_call", "Code hashes", "Measured gas"],
    },
    offline: {
      title: "Offline verifier",
      lead: "A single HTML file that checks the signature vectors and build hashes with the network switched off.",
      flows: ["Download the file", "Its SHA-256", "Run with no network"],
      unavailable: "The offline verifier file is not part of this build yet. It is published together with the signature vectors and build hashes.",
    },
    bridge: {
      title: "Bridge",
      lead: "Get a deposit address derived from published keys, follow confirmations, and withdraw sats back to Bitcoin.",
      flows: ["Deposit address, checked against published keys", "Confirmations", "Minting", "Withdrawal and payout proof"],
    },
    reserves: {
      title: "Reserves",
      lead: "Supply on chain, attested reserves, the custody descriptor and every reserve UTXO, with links to check each one yourself.",
      flows: ["Supply and owed withdrawals", "Attestation age and height", "Descriptor and keys", "UTXO list"],
    },
    trade: {
      title: "Trade",
      lead: `Perpetuals on BTC, margined in ${brand.collateralToken.symbol} and counted in sats, with two-step orders against fresh oracle rounds.`,
      flows: ["Market status", "Order ticket", "Positions", "Order lifecycle"],
    },
    pool: {
      title: "Provide",
      lead: `Fund the counterparty pool with ${brand.collateralToken.symbol}, counted in sats. Realised history only, by period.`,
      flows: ["NAV per share", "Utilisation", "Deposit", "Withdrawal queue"],
    },
    stake: {
      title: "Stake",
      lead: `Stake ${brand.ticker} and claim a share of protocol fees, paid in sats. Realised distributions only.`,
      flows: ["Stake and unstake", "Realised distributions", "Buybacks"],
    },
    connectsTo: "Connects to",
    whatItDoes: "What this screen does",
  },

  spot: {
    title: "Spot desk",
    lead: "Swap Stock Tokens against WETH, USDG or ETH through existing on-chain liquidity. Your wallet calls the router directly; this app never holds spot funds.",
    from: "You pay",
    to: "You receive",
    amount: "Amount",
    selectToken: "Select token",
    swap: "Swap",
    review: "Review swap",
    unavailableTitle: "No verified on-chain liquidity yet",
    unavailableBody: "The desk quotes only against venue addresses and tokens that have been checked against official sources. None have been checked on this network yet, so nothing can be quoted or signed.",
    blockers: {
      "no-venue": "No DEX deployment is recorded for this network.",
      "venue-unverified": "DEX router and quoter addresses are not verified.",
      "no-allowlist": "The Stock Token allowlist is empty until read from the official Token Contracts page.",
      "no-quote-tokens": "WETH and USDG addresses are not yet verified.",
    } as Record<string, string>,
    pending: "Pending checks",
    route: "Route",
    hops: (n: number, fees: string) => `${n} hop${n === 1 ? "" : "s"} · ${fees}`,
    priceImpact: "Price impact",
    minReceived: "Minimum received",
    slippage: "Slippage tolerance",
    slippageHelp: "The swap reverts if you would receive less than this much below the quote.",
    slippageWarn: "Above 1%: you may receive noticeably less than quoted.",
    slippageInvalid: (min: string, max: string) => `Enter a value between ${min} and ${max}.`,
    deadline: (mins: number) => `Deadline ${mins} minutes`,
    approvals: "Approvals are for the exact amount of each swap, never unlimited.",
    deviation: (pct: string) => `Pool price differs from the reference price by ${pct}.`,
    deviationConfirm: "I understand and want to continue",
    marketHours: "Reference price is from the last market close.",
    satsHidden: "Sats pricing is hidden until the BTC/USD feed is verified (V13).",
    depositAfter: "Offer a vault deposit after the swap",
    noFee: "No fee is charged by this app on spot swaps.",
    issuer: "Stock Token issuer disclaimer",
    issuerNote: "Stock Tokens are issued by a third party. Read the issuer's own wording before trading.",
    boardTitle: "Stocks in sats",
    boardEmpty: "No Stock Tokens are on the verified allowlist for this network.",
    settings: "Swap settings",
  },

  scan: {
    title: "Exposure scan",
    lead: "When an address sends a transaction, its signature reveals the public key behind it. Anyone with a large enough quantum computer could work back from a public key to the private key. This scan checks whether that has happened on this network.",
    label: "Address",
    placeholder: "0x…",
    submit: "Scan",
    invalid: "That is not a valid address.",
    reading: "Reading from the chain…",
    verdicts: {
      exposed: {
        title: "Public key exposed",
        body: (n: string, chain: string) => `This address has sent ${n} on ${chain}. Its public key can be recovered from any of them.`,
        next: "Funds held by this key alone depend on elliptic-curve security. The vault adds a hash-based key that does not.",
      },
      "not-seen": {
        title: "No outgoing transaction seen",
        body: (chain: string) => `This address has not sent a transaction on ${chain}. Its public key has not been revealed by a transaction here.`,
        next: "That is not a clean bill of health. The same key may have signed on other chains or signed off-chain messages, and this scan cannot see those.",
      },
      contract: {
        title: "This is a contract",
        body: "Contracts have no private key of their own. What matters is who controls them, and how.",
        next: "Check the contract's owners or signers instead.",
      },
      delegated: {
        title: "Delegated account, key exposed",
        body: (n: string, chain: string) => `This account delegates its code (EIP-7702) and has sent ${n} on ${chain}. Its own key still signs and is exposed.`,
        next: "Delegation does not retire the original key.",
      },
    },
    txs: (n: bigint) => `${n.toLocaleString("en-US")} transaction${n === 1n ? "" : "s"}`,
    sources: {
      agree: (labels: readonly string[], block: string) => `Read from ${labels.join(" and ")} at block ${block}; they agree.`,
      single: (label: string, block: string) => `Read from ${label} only, at block ${block}. A second RPC was not available, so this result is not cross-checked.`,
      disagree: "The two RPC endpoints returned different answers. Do not rely on either until they agree.",
      unavailable: "RPC unreachable. No verdict can be given.",
    },
    ethTitle: "Ethereum mainnet",
    ethNotConfigured: "No Ethereum mainnet RPC is configured, so activity there is not checked.",
    limits: "What this scan does not see: other chains not listed here, signed off-chain messages, and keys shared between addresses.",
  },

  contracts: {
    title: "Contracts",
    lead: "Addresses, explorer links and code hashes from the deployment file bundled with this build, and who can change what.",
    expectedByStage: (s: number) => `Stage ${s}`,
    name: "Contract",
    address: "Address",
    codeHash: "Code hash",
    whoTitle: "Who can change what",
    whoNote: "The design, from the trust model. Live governor state and the proposal queue appear here once the governor is deployed.",
    governorQueue: "Governor queue",
    governorPending: "No governor deployment is recorded for this network.",
    governorAt: "Governor",
    governorQueueNote: "Every change goes through this contract and waits out its timelock in public. This build does not list queued proposals; read them from the governor's transactions on the explorer.",
    openExplorer: "Open on the explorer",
    explorerUnverified: "Explorer URL not yet verified (V1).",
    commit: "Build commit",
    notDeployedCell: "Not deployed",
    stageNotLive: "Not live in this build",
  },

  status: {
    title: "Status",
    lead: "Live health of the endpoints this app reads, and which configuration values have been verified against official sources.",
    apiTitle: "Service status",
    apiSource: (url: string) => `From ${url}/v1/status`,
    apiNotConfigured: "No status API is configured. Showing direct RPC checks from your browser instead.",
    apiUnreachable: "The status API did not answer.",
    rpcTitle: "RPC endpoints",
    rpc: { endpoint: "Endpoint", chainId: "Chain id", head: "Latest block", age: "Block age", latency: "Latency", source: "Source" },
    rpcFromConfig: "From config (unverified public RPC)",
    rpcFromEnv: "From environment",
    rpcChainMismatch: (got: number, want: number) => `Reports chain ${got}, expected ${want}`,
    rpcDown: "Unreachable",
    rpcOneOnly: "Only one RPC is configured. Security-relevant reads cannot be cross-checked and signing stays blocked.",
    configTitle: "Configuration verification",
    configNote: "Every value below carries its source and date. Unverified values are never used to sign.",
    item: "Item",
    value: "Value",
    state: "State",
    source: "Source",
    deploymentsTitle: "Deployment",
    deploymentsNote: (chain: string) => `Contracts recorded for ${chain} in the deployment file bundled with this build.`,
    stageCount: (stage: number, n: number, total: number) => `Stage ${stage}: ${n} of ${total} deployed`,
    seeContracts: "All addresses",
    noneVerified: "Nothing verified yet",
    rows: {
      chainId: "chain id",
      rpc: "public RPC",
      explorer: "explorer",
      feed: (market: string) => `${market} price feed`,
      allowlist: "Stock Token allowlist (entries)",
      venues: "DEX venues (entries)",
    },
    check: "Check again",
  },

  portfolio: {
    title: "Portfolio",
    lead: "What this wallet holds on this network. More sections appear as each stage ships.",
    wallet: "Wallet",
    native: "ETH",
    tokensUnverified: "No token addresses are verified for this network yet. Token balances appear once they are (V2, V5).",
    vault: "Vault",
    connect: "Connect a wallet to see balances.",
  },

  docs: {
    title: "Docs",
    lead: "How each part works, what it trusts, and what it does not protect against.",
    notLive: (stage: number) => `Describes stage ${stage}. Not live in this build.`,
    onThisPage: "On this page",
    citeNote: "Citations point to the build specification until contract line references are generated.",
    next: "Next",
    previous: "Previous",
  },
  guides: {
    title: "Guides",
    lead: "Step by step, with what to check at each step.",
  },
  answers: {
    title: "Answers",
    lead: "Short answers. Each links to the longer explanation.",
    more: "Read more",
  },
  legal: {
    title: "Legal",
    lead: "Terms of use and risk notices.",
  },
  notFound: {
    title: "An empty hold.",
    body: "The door is ajar and nothing is inside. The page you asked for does not exist, or is not part of this build.",
    home: "Back to the entrance",
    docs: "Browse the docs",
  },

  components: {
    copy: "Copy",
    copied: "Copied",
    keyMeter: (used: number, total: number) => `${used.toLocaleString("en-US")} of ${total.toLocaleString("en-US")} one-time keys used`,
    keyMeterRemaining: (left: number) => `${left.toLocaleString("en-US")} left`,
    notches: (n: number, of: number) => `${n} of ${of} confirmations`,
    liqDistance: (pct: string) => `${pct} from liquidation`,
    liqNear: "Close to liquidation",
    stepDone: "Done",
    stepCurrent: "In progress",
    stepPending: "Waiting",
    stepFailed: "Failed",
    loading: "Loading",
    dismiss: "Dismiss",
    source: "Source",
    asOf: (d: string) => `as of ${d}`,
  },

  meta: {
    home: { title: `${N}: launch, hold and trade, all in BTC`, description: copyDescription() },
    vault: { title: "Vault", description: "A post-quantum vault: withdrawals need your wallet and a one-time hash-based key." },
    spot: { title: "Spot desk", description: "Swap Stock Tokens through existing on-chain liquidity, with exact approvals and minimum received always set." },
    scan: { title: "Exposure scan", description: "Check whether an address has revealed its public key on chain." },
    proof: { title: "Proof", description: "Run the signature vectors against the deployed verifier in your browser." },
    offline: { title: "Offline verifier", description: "Check the signature vectors and build hashes with the network switched off." },
    contracts: { title: "Contracts", description: "Deployed addresses, code hashes, and who can change what." },
    status: { title: "Status", description: "Endpoint health and the verification state of every configuration value." },
    portfolio: { title: "Portfolio", description: "Balances for the connected wallet on this network." },
    bridge: { title: "Bridge", description: "BTC in, sats out. Custodial, SPV-checked, capped." },
    reserves: { title: "Reserves", description: "Supply, attested reserves and every reserve UTXO." },
    trade: { title: "Trade", description: `Perpetuals margined in ${brand.collateralToken.symbol}, counted in sats, against an open pool.` },
    pool: { title: "Provide", description: `Supply ${brand.collateralToken.symbol} to the counterparty pool, with realised history only.` },
    stake: { title: "Stake", description: `Stake ${brand.ticker} for a share of realised protocol fees.` },
    docs: { title: "Docs", description: "How each part works and what it does not protect against." },
    guides: { title: "Guides", description: "Step-by-step guides with checks at every step." },
    answers: { title: "Answers", description: "Short answers to common questions." },
    legal: { title: "Legal", description: "Terms of use and risk notices." },
    govern: { title: "Approve", description: "Owner and guardian approvals for the governor calls this deployment recorded." },
    notFound: { title: "Not found", description: "An empty hold." },
  },
} as const;

function copyDescription() {
  return `A token launchpad on ${brand.chain.name} where every launch is paired with BTC, run on the Pons launch protocol. Also a BTC vault whose withdrawals need a wallet key and a one-time hash key.`;
}

export interface DocEntry {
  slug: string;
  title: string;
  summary: string;
  stage: StageTag;
}

export const DOCS: DocEntry[] = [
  { slug: "threat-model", title: "Threat model", summary: "Who we defend against, and who we do not.", stage: 1 },
  { slug: "trust", title: "Trust model", summary: "Who can take your money, part by part.", stage: 1 },
  { slug: "signature", title: "One-time signatures", summary: "WOTS+, and why a key signs exactly once.", stage: 1 },
  { slug: "vault", title: "The vault", summary: "Two signatures to move funds; one slow exit without.", stage: 1 },
  { slug: "verify", title: "Verify it yourself", summary: "Vectors, code hashes and the offline file.", stage: 1 },
  { slug: "governance", title: "Governance", summary: "What the governor can change, and what it never can.", stage: 2 },
  { slug: "bridge", title: "The bridge", summary: "Custodial BTC, SPV-proven minting, caps and pause.", stage: 2 },
  { slug: "reserves", title: "Proof of reserves", summary: "What an attestation proves, and what it cannot.", stage: 2 },
  { slug: "perps-math", title: "Perps maths", summary: "PnL, fees and rounding, exactly.", stage: 3 },
  { slug: "oracle-and-circuit-breakers", title: "Oracle and circuit breakers", summary: "Two sources, staleness, market hours.", stage: 3 },
  { slug: "funding", title: "Funding", summary: "Skew-based, continuous, zero-sum between traders.", stage: 3 },
  { slug: "liquidations", title: "Liquidations", summary: "When a position closes, and who pays bad debt.", stage: 3 },
  { slug: "pool", title: "The pool", summary: "LPs are the counterparty. Withdrawals queue.", stage: 3 },
  { slug: "margin-quantum-mode", title: "Margin quantum mode", summary: "The vault's protection, for a margin account.", stage: 3 },
];

export const GUIDES: DocEntry[] = [
  { slug: "open-a-vault", title: "Open a vault", summary: "Create a key tree, back it up, deposit.", stage: 1 },
  { slug: "swap-a-stock", title: "Swap a Stock Token", summary: "Quote, check, approve exactly, swap.", stage: 1 },
  { slug: "verify-the-build", title: "Verify the build", summary: "Check code hashes and vectors yourself.", stage: 1 },
  { slug: "deposit-btc", title: "Deposit BTC", summary: "Derive and check your address, send, wait.", stage: 2 },
  { slug: "withdraw-btc", title: "Withdraw BTC", summary: "Burn sats, set a fee cap, watch the payout.", stage: 2 },
  { slug: "check-reserves", title: "Check the reserves", summary: "Recompute the total and the UTXO root.", stage: 2 },
  { slug: "open-a-trade", title: "Open a trade", summary: "Collateral, leverage, acceptable price.", stage: 3 },
  { slug: "provide-liquidity", title: "Provide liquidity", summary: "Deposit sats, understand the queue.", stage: 3 },
  { slug: "turn-on-quantum-mode", title: "Turn on quantum mode", summary: "Protect a margin account with a hash key.", stage: 3 },
  { slug: "run-a-keeper", title: "Run a keeper", summary: "Execute orders and liquidations permissionlessly.", stage: 3 },
];

export interface Answer {
  id: string;
  q: string;
  a: string;
  href: string;
  link: string;
}

export const ANSWERS: Answer[] = [
  {
    id: "what",
    q: `What is ${N}?`,
    a: `A venue on ${brand.chain.name} for holding Bitcoin and, in later stages, trading against an open pool with sats as margin. Its vault needs two unrelated signatures to move funds: your wallet's, and a one-time hash-based key.`,
    href: "/docs/trust",
    link: "The trust model",
  },
  {
    id: "bridge-trustless",
    q: "Is the bridge trustless?",
    a: "No. BTC you deposit is held by a custodian signer set, and if enough signers collude they can take it. The contracts only mint against proven Bitcoin payments, cap how much can be minted, and stop minting when reserves fall short.",
    href: "/docs/bridge",
    link: "How the bridge works",
  },
  {
    id: "stocks-btc",
    q: "Why are stocks priced against BTC?",
    a: "Margin and profit are in sats, so prices are expressed in sats too: the stock's USD price divided by BTC's USD price. A long position on a stock gains when the stock rises against Bitcoin, not against the dollar.",
    href: "/docs/perps-math",
    link: "The perps maths",
  },
  {
    id: "post-quantum",
    q: "What does post-quantum mean here?",
    a: "Wallet keys rely on elliptic curves, which a large quantum computer could break. The vault also requires a WOTS+ signature, built only from hash functions. Quantum timelines are uncertain; the second key is there so that you do not have to bet on them.",
    href: "/docs/signature",
    link: "One-time signatures",
  },
  {
    id: "wallet-stolen",
    q: "What if my wallet key is stolen?",
    a: "With the wallet key alone, a thief can only start a 14-day exit, visible to everyone. You, or anyone you give a one-time signature to, can cancel it. Move funds to a new address with your hash key before the clock runs out.",
    href: "/docs/vault",
    link: "The vault",
  },
  {
    id: "key-lost",
    q: "What if I lose my key file and recovery phrase?",
    a: "Your wallet can still start the 14-day exit, which then moves everything out and closes the account for good. Open a new vault from a new address afterwards.",
    href: "/docs/vault",
    link: "Exits and closing",
  },
  {
    id: "one-time",
    q: "Why can each hash key sign only once?",
    a: "A signature reveals part of each hash chain. One signature is safe; two different signatures from the same key reveal enough for someone to forge a third. The app keeps a local ledger and refuses to sign twice.",
    href: "/docs/signature",
    link: "Why one-time",
  },
  {
    id: "stock-tokens",
    q: "What are Stock Tokens?",
    a: "Tokens on Robinhood Chain issued by a third party that track listed shares. They are not offered to US persons and are restricted in several jurisdictions. Read the issuer's own disclaimer before using them.",
    href: "/legal",
    link: "Legal and risk notices",
  },
  {
    id: "counterparty",
    q: "Who is on the other side of a perps trade?",
    a: "An open liquidity pool funded with sats. When traders win, the pool pays; when they lose, the pool gains. Every profit is capped and reserved when the position opens.",
    href: "/docs/pool",
    link: "The pool",
  },
  {
    id: "team-funds",
    q: "Can the team move my funds?",
    a: "Not in the vault: it has no admin, no pause and no fee. Elsewhere, the governor can change bounded risk parameters behind a multisig, a guardian hash signature and a timelock, but it cannot move balances or mint.",
    href: "/docs/governance",
    link: "Governance",
  },
  {
    id: "no-prices",
    q: "Why are no prices shown yet?",
    a: "Every price must come from a verified on-chain feed. The BTC/USD and stock feeds have not been checked against official sources for this build, so the board stays empty rather than showing numbers nobody verified.",
    href: "/status",
    link: "Verification status",
  },
  {
    id: "scan",
    q: "What does the exposure scan tell me?",
    a: "Whether an address has sent a transaction on this network, which reveals its public key. It cannot see other chains, signed messages, or reused keys, so a clean result is not proof of safety.",
    href: "/scan",
    link: "Run a scan",
  },
  {
    id: "numbers",
    q: "Where do the numbers on screen come from?",
    a: "From a live chain read, a configuration entry with its source and date, or a measurement written by a test run. Nothing is estimated for display. Where a value is unverified, the screen says so.",
    href: "/status",
    link: "Configuration sources",
  },
  {
    id: "sats-token",
    q: `What is ${SATS}?`,
    a: `The sats token minted by the bridge. It has zero decimals: one unit is one satoshi. It is only as good as the BTC the custodians hold, which is why reserves are published.`,
    href: "/docs/reserves",
    link: "Proof of reserves",
  },
  {
    id: "fees-spot",
    q: "Does the spot desk charge a fee?",
    a: "No. Your wallet calls the venue's router directly. The venue's own pool fees still apply and are part of the quote you see.",
    href: "/guides/swap-a-stock",
    link: "Swap a Stock Token",
  },
];

export const LEGAL_LINKS = {
  issuerDisclaimerLabel: "Stock Token issuer disclaimer (official documentation)",
} as const;
