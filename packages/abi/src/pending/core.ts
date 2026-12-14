// PENDING ABI: hand-written from the build prompt, NOT generated from forge artifacts.
//
// SableVault, SableVerifierRouter and SableKeys (packages/contracts/src/core/*) are being written in a
// parallel workstream and had no artifacts when this file was written. Events, errors and the functions the
// services call are transcribed from Appendix Q7.2 (vault), Q7.4 (router) and Q7.5 (keys) of
// docs/spec/build-prompt.md. Event signatures there are exact, so topic hashes will match the real contracts.
//
// Assumption not fixed by the spec: `RootAnnounced(address indexed account, bytes32 root)` indexing
// (Q7.5 only gives the name and arguments). Topic0 does not depend on indexing; decoding does.
//
// When the contracts land: run `node packages/abi/scripts/gen.mjs`, switch imports to
// `SableVaultAbi` / `SableVerifierRouterAbi` / `SableKeysAbi` from "../generated", and delete this file.
// `test/abi.test.ts` ("agree with generated artifacts") compares these against generated ABIs automatically once they exist.

export const PendingSableVaultAbi = [
  { type: "event", name: "RootSet", anonymous: false, inputs: [
    { name: "account", type: "address", indexed: true },
    { name: "root", type: "bytes32", indexed: true },
  ] },
  { type: "event", name: "RootRotated", anonymous: false, inputs: [
    { name: "account", type: "address", indexed: true },
    { name: "oldRoot", type: "bytes32", indexed: true },
    { name: "newRoot", type: "bytes32", indexed: true },
  ] },
  { type: "event", name: "RootRetired", anonymous: false, inputs: [
    { name: "account", type: "address", indexed: true },
    { name: "root", type: "bytes32", indexed: true },
  ] },
  { type: "event", name: "KeyUsed", anonymous: false, inputs: [
    { name: "root", type: "bytes32", indexed: true },
    { name: "leaf", type: "uint32", indexed: false },
    { name: "action", type: "uint8", indexed: false },
  ] },
  { type: "event", name: "Deposited", anonymous: false, inputs: [
    { name: "account", type: "address", indexed: true },
    { name: "token", type: "address", indexed: true },
    { name: "amount", type: "uint256", indexed: false },
  ] },
  { type: "event", name: "Withdrawn", anonymous: false, inputs: [
    { name: "account", type: "address", indexed: true },
    { name: "token", type: "address", indexed: true },
    { name: "to", type: "address", indexed: false },
    { name: "amount", type: "uint256", indexed: false },
    { name: "leaf", type: "uint32", indexed: false },
  ] },
  { type: "event", name: "ExitRequested", anonymous: false, inputs: [
    { name: "account", type: "address", indexed: true },
    { name: "nonce", type: "uint64", indexed: true },
    { name: "to", type: "address", indexed: false },
    { name: "unlockAt", type: "uint64", indexed: false },
    { name: "expiresAt", type: "uint64", indexed: false },
  ] },
  { type: "event", name: "ExitCancelled", anonymous: false, inputs: [
    { name: "account", type: "address", indexed: true },
    { name: "nonce", type: "uint64", indexed: true },
    { name: "leaf", type: "uint32", indexed: false },
    { name: "wasPending", type: "bool", indexed: false },
  ] },
  { type: "event", name: "ExitExecuted", anonymous: false, inputs: [
    { name: "account", type: "address", indexed: true },
    { name: "nonce", type: "uint64", indexed: true },
    { name: "to", type: "address", indexed: false },
  ] },
  { type: "event", name: "ExitTransfer", anonymous: false, inputs: [
    { name: "account", type: "address", indexed: true },
    { name: "token", type: "address", indexed: true },
    { name: "to", type: "address", indexed: false },
    { name: "amount", type: "uint256", indexed: false },
    { name: "ok", type: "bool", indexed: false },
  ] },
  { type: "event", name: "ClosedClaim", anonymous: false, inputs: [
    { name: "account", type: "address", indexed: true },
    { name: "token", type: "address", indexed: true },
    { name: "to", type: "address", indexed: false },
    { name: "amount", type: "uint256", indexed: false },
  ] },
  { type: "event", name: "SurplusSwept", anonymous: false, inputs: [
    { name: "token", type: "address", indexed: true },
    { name: "to", type: "address", indexed: false },
    { name: "amount", type: "uint256", indexed: false },
  ] },
  { type: "function", name: "cancelExit", stateMutability: "nonpayable", inputs: [
    { name: "account", type: "address" },
    { name: "nonce", type: "uint64" },
    { name: "leaf", type: "uint32" },
    { name: "sig", type: "bytes" },
  ], outputs: [] },
  { type: "function", name: "rootOf", stateMutability: "view", inputs: [{ name: "account", type: "address" }],
    outputs: [{ name: "", type: "bytes32" }] },
  { type: "function", name: "closed", stateMutability: "view", inputs: [{ name: "account", type: "address" }],
    outputs: [{ name: "", type: "bool" }] },
  { type: "function", name: "exitNonce", stateMutability: "view", inputs: [{ name: "account", type: "address" }],
    outputs: [{ name: "", type: "uint64" }] },
  { type: "function", name: "isUsed", stateMutability: "view", inputs: [
    { name: "root", type: "bytes32" }, { name: "leaf", type: "uint32" },
  ], outputs: [{ name: "", type: "bool" }] },
] as const;

export const PendingSableVerifierRouterAbi = [
  { type: "event", name: "VerifierSet", anonymous: false, inputs: [
    { name: "scheme", type: "uint8", indexed: true },
    { name: "impl", type: "address", indexed: false },
  ] },
  { type: "event", name: "AdminTransferStarted", anonymous: false, inputs: [
    { name: "to", type: "address", indexed: true },
  ] },
  { type: "event", name: "AdminTransferred", anonymous: false, inputs: [
    { name: "from", type: "address", indexed: true },
    { name: "to", type: "address", indexed: true },
  ] },
] as const;

export const PendingSableKeysAbi = [
  { type: "event", name: "RootAnnounced", anonymous: false, inputs: [
    { name: "account", type: "address", indexed: true },
    { name: "root", type: "bytes32", indexed: false },
  ] },
] as const;
