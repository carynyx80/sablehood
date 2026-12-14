// PENDING ABI: hand-written, NOT generated from forge artifacts.
//
// SablePerps is being written in a parallel workstream and had no artifact when this file was written.
// Function names come from section 7.4 of docs/spec/build-prompt.md:
//   requestOrder(market, isLong, sizeDelta, collateralDelta, acceptablePrice, executionFee, kind),
//   cancelOrder, executeOrder(id), liquidate(account, market), pokeFunding(market),
//   plus the margin cancelExit of section 4.2 (same shape as the vault's, Q7.2).
// The spec names the event `OrderRequested` (7.5) but not its fields. EVERY event below, and the parameter
// types of every function, are PROVISIONAL choices made here so the keepers and the indexer can be written;
// they must be replaced by the generated `SablePerpsAbi` when the contract exists. The keepers use this ABI
// only through apps/keepers/src/perps-adapter.ts, and the indexer only through its perps projection, so the
// swap touches two files. `test/abi.test.ts` ("agree with generated artifacts") flags any mismatch once the artifact appears.

export const PendingSablePerpsAbi = [
  { type: "function", name: "executeOrder", stateMutability: "nonpayable",
    inputs: [{ name: "id", type: "uint256" }], outputs: [] },
  { type: "function", name: "liquidate", stateMutability: "nonpayable",
    inputs: [{ name: "account", type: "address" }, { name: "marketId", type: "uint256" }], outputs: [] },
  { type: "function", name: "pokeFunding", stateMutability: "nonpayable",
    inputs: [{ name: "marketId", type: "uint256" }], outputs: [] },
  { type: "function", name: "cancelExit", stateMutability: "nonpayable", inputs: [
    { name: "account", type: "address" },
    { name: "nonce", type: "uint64" },
    { name: "leaf", type: "uint32" },
    { name: "sig", type: "bytes" },
  ], outputs: [] },
  { type: "event", name: "OrderRequested", anonymous: false, inputs: [
    { name: "id", type: "uint256", indexed: true },
    { name: "account", type: "address", indexed: true },
    { name: "marketId", type: "uint256", indexed: true },
    { name: "isLong", type: "bool", indexed: false },
    { name: "sizeDelta", type: "uint256", indexed: false },
    { name: "collateralDelta", type: "uint256", indexed: false },
    { name: "acceptablePrice", type: "uint256", indexed: false },
    { name: "executionFee", type: "uint256", indexed: false },
    { name: "kind", type: "uint8", indexed: false },
    { name: "requestTime", type: "uint256", indexed: false },
  ] },
  { type: "event", name: "OrderExecuted", anonymous: false, inputs: [
    { name: "id", type: "uint256", indexed: true },
    { name: "account", type: "address", indexed: true },
    { name: "marketId", type: "uint256", indexed: true },
    { name: "price", type: "uint256", indexed: false },
    { name: "fee", type: "uint256", indexed: false },
    { name: "keeper", type: "address", indexed: false },
  ] },
  { type: "event", name: "OrderCancelled", anonymous: false, inputs: [
    { name: "id", type: "uint256", indexed: true },
    { name: "account", type: "address", indexed: true },
    { name: "reason", type: "uint8", indexed: false },
  ] },
  { type: "event", name: "PositionUpdated", anonymous: false, inputs: [
    { name: "account", type: "address", indexed: true },
    { name: "marketId", type: "uint256", indexed: true },
    { name: "isLong", type: "bool", indexed: false },
    { name: "size", type: "uint256", indexed: false },
    { name: "entryPrice", type: "uint256", indexed: false },
    { name: "collateral", type: "uint256", indexed: false },
    { name: "reserve", type: "uint256", indexed: false },
    { name: "realisedPnl", type: "int256", indexed: false },
  ] },
  { type: "event", name: "Liquidated", anonymous: false, inputs: [
    { name: "account", type: "address", indexed: true },
    { name: "marketId", type: "uint256", indexed: true },
    { name: "liquidator", type: "address", indexed: true },
    { name: "price", type: "uint256", indexed: false },
    { name: "liquidatorReward", type: "uint256", indexed: false },
    { name: "toPool", type: "uint256", indexed: false },
    { name: "badDebt", type: "uint256", indexed: false },
  ] },
  { type: "event", name: "FundingUpdated", anonymous: false, inputs: [
    { name: "marketId", type: "uint256", indexed: true },
    { name: "rate", type: "int256", indexed: false },
    { name: "fundingIndex", type: "int256", indexed: false },
    { name: "timestamp", type: "uint256", indexed: false },
  ] },
] as const;
