#!/usr/bin/env node
// Merges the per-stage files written by the planned deploy scripts into the single deployments/<chainId>.json
// that the services (packages/abi DeploymentsSchema), the web bundle (apps/web/scripts/bundle-deployments.mjs)
// and scripts/build-hashes.mjs read.
//
//   node scripts/deploy/assemble-deployments.mjs --chain <id> [--dir deployments]   merge stage files
//   node scripts/deploy/assemble-deployments.mjs --chain <id> --check [--dir ...]   validate the merged file
//
// Inputs (whichever exist): <dir>/<id>.governance.json, <id>.stage1.json, <id>.stage2.json, <id>.stage3.json.
// Deploy tx hashes and blocks are NOT invented here: an entry keeps the deployTx/block already recorded in the
// existing <id>.json for the same address, and new entries get them from `build-hashes.mjs --update-deployment`
// (forge broadcast receipts). `--check` fails while any entry lacks them.
//
// No dependencies (runs before `pnpm install` and in node:test).
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

export const STAGES = ["governance", "stage1", "stage2", "stage3"];
const ADDR = /^0x[0-9a-fA-F]{40}$/;
const TX = /^0x[0-9a-fA-F]{64}$/;

export class AssembleError extends Error {
  name = "AssembleError";
}

function readJson(p) {
  try {
    return JSON.parse(readFileSync(p, "utf8"));
  } catch (e) {
    throw new AssembleError(`${p}: ${e.message}`);
  }
}

/** Loads the stage files present in `dir` for `chainId`. */
export function loadStages(dir, chainId) {
  const out = {};
  for (const s of STAGES) {
    const p = join(dir, `${chainId}.${s}.json`);
    if (!existsSync(p)) continue;
    const j = readJson(p);
    if (Number(j.chainId) !== Number(chainId)) throw new AssembleError(`${p} is for chain ${j.chainId}, not ${chainId}`);
    out[s] = j;
  }
  return out;
}

function sameAddr(a, b) {
  return typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();
}

function canonicalCompiler(c, where) {
  if (!c) throw new AssembleError(`${where}: no compiler block`);
  return {
    version: String(c.solc ?? c.version),
    optimizer: Boolean(c.optimizer),
    runs: Number(c.optimizerRuns ?? c.runs),
    viaIR: Boolean(c.viaIR),
    evmVersion: String(c.evmVersion),
  };
}

/**
 * Pure merge: `stages` = { governance?, stage1?, stage2?, stage3? } (parsed stage files), `existing` = the current
 * <id>.json or null. Returns the canonical deployments object.
 */
export function assemble(chainId, stages, existing = null) {
  const present = STAGES.filter((s) => stages[s]);
  if (present.length === 0) throw new AssembleError(`no stage files for chain ${chainId}`);
  // Stage 3 on an existing BTC token (params.externalCollateral) does not need stage 2.
  const external = Boolean(stages.stage3?.params?.externalCollateral) && !stages.stage2;
  const order = external ? STAGES.filter((s) => s !== "stage2") : STAGES;
  for (let i = 0; i < present.length; i++) {
    if (present[i] !== order[i]) throw new AssembleError(`stage files out of order: ${present.join(", ")} (each stage needs the one before)`);
  }

  // compiler: every stage must agree
  let compiler = null;
  for (const s of present) {
    const c = canonicalCompiler(stages[s].compiler, `${chainId}.${s}.json`);
    if (compiler && JSON.stringify(c) !== JSON.stringify(compiler)) {
      throw new AssembleError(`compiler settings differ between stages: ${JSON.stringify(compiler)} vs ${JSON.stringify(c)} (${s})`);
    }
    compiler = c;
  }

  // contracts: union; the same name must have the same address everywhere
  const contracts = {};
  for (const s of present) {
    for (const [name, address] of Object.entries(stages[s].contracts ?? {})) {
      if (typeof address !== "string" || !ADDR.test(address)) throw new AssembleError(`${s}: ${name} has no valid address`);
      if (contracts[name] && !sameAddr(contracts[name].address, address)) {
        throw new AssembleError(`${name} has two addresses: ${contracts[name].address} and ${address} (${s})`);
      }
      const prev = existing?.contracts?.[name];
      const entry = { address };
      if (prev && typeof prev === "object" && sameAddr(prev.address, address)) {
        if (prev.deployTx) entry.deployTx = prev.deployTx;
        if (prev.block !== undefined && prev.block !== null) entry.block = prev.block;
      }
      const artifact = stages[s].artifacts?.[name];
      if (artifact && artifact !== name) entry.artifact = artifact;
      contracts[name] = contracts[name] ?? entry;
    }
  }

  const g = stages.governance;
  const latest = stages[present[present.length - 1]];
  const commit = latest.gitCommit || g.gitCommit || existing?.commit || "";

  const roles = {
    deployer: g.plan.deployer,
    multisig: g.contracts.SableMultisig,
    multisigOwners: g.params.multisigOwners,
    multisigThreshold: Number(g.params.multisigThreshold),
    governor: g.contracts.SableGovernor,
    guardianRoot: g.params.guardianRoot,
    governorStandardDelaySec: Number(g.params.standardDelay),
    governorBridgeUnpauseDelaySec: Number(g.params.bridgeUnpauseDelay),
  };
  if (stages.stage1) {
    roles.routerAdmin = stages.stage1.params.routerAdmin;
    roles.vaultOwner = stages.stage1.params.vaultOwner;
  }
  if (stages.stage2) {
    roles.bridgeOperator = stages.stage2.params.bridgeOperator;
    roles.reservesAttester = stages.stage2.params.reservesAttester;
    roles.pauseGuardians = stages.stage2.params.pauseGuardians;
  }
  if (stages.stage3) roles.feeRecipient = stages.stage3.params.feeRecipient;

  const out = {
    chainId: Number(chainId),
    commit,
    compiler,
    contracts,
    deployer: g.plan.deployer,
    plan: { deployer: g.plan.deployer, baseNonce: Number(g.plan.baseNonce), predicted: g.predicted },
    roles,
    governorAllowlist: g.allowlist,
    stages: Object.fromEntries(
      present.map((s) => [s, { gitCommit: stages[s].gitCommit, script: stages[s].script, scriptBlock: Number(stages[s].scriptBlock) }]),
    ),
  };
  if (stages.stage2) {
    out.custody = {
      threshold: Number(stages.stage2.custody.threshold),
      xpubs: stages.stage2.custody.xpubs,
    };
    out.bridge = stages.stage2.params;
  }
  if (stages.stage3) {
    out.perps = {
      collateral: stages.stage3.params.sats,
      externalCollateral: Boolean(stages.stage3.params.externalCollateral),
      sequencerFeed: stages.stage3.params.sequencerFeed,
      minExecutionFee: Number(stages.stage3.params.minExecutionFee),
      lpName: stages.stage3.params.lpName,
      lpSymbol: stages.stage3.params.lpSymbol,
      marketsListed: Boolean(stages.stage3.marketsListed),
    };
    out.governorCalls = stages.stage3.governorCalls ?? [];
  }
  return out;
}

/**
 * Adds the contracts of a standalone deploy record (e.g. <id>.launch.json, written by DeployLaunchRegistry, which
 * is outside the governance -> stage1 -> stage2 -> stage3 plan) to the merged file, so re-assembling never drops them.
 */
export function mergeStandalone(dep, record, label) {
  if (Number(record.chainId) !== dep.chainId) throw new AssembleError(`${label}: chainId ${record.chainId} != ${dep.chainId}`);
  for (const [name, e] of Object.entries(record.contracts ?? {})) {
    const address = typeof e === "string" ? e : e?.address;
    if (typeof address !== "string" || !ADDR.test(address)) throw new AssembleError(`${label}: ${name} has no valid address`);
    if (dep.contracts[name] && !sameAddr(dep.contracts[name].address, address)) {
      throw new AssembleError(`${name} has two addresses: ${dep.contracts[name].address} and ${address} (${label})`);
    }
    const entry = { address };
    const tx = typeof e === "object" ? (e.deployTx ?? e.txHash) : undefined;
    if (tx) entry.deployTx = tx;
    if (typeof e === "object" && Number.isInteger(e.block)) entry.block = e.block;
    dep.contracts[name] = entry;
  }
  return dep;
}

/** Errors that keep the merged file from being what the services accept (packages/abi DeploymentsSchema). */
export function validate(dep, chainId) {
  const errs = [];
  if (dep.chainId !== Number(chainId)) errs.push(`chainId ${dep.chainId} != ${chainId}`);
  if (typeof dep.commit !== "string" || dep.commit.length < 7) errs.push("commit missing (set GIT_COMMIT when deploying)");
  const c = dep.compiler ?? {};
  if (typeof c.version !== "string" || typeof c.optimizer !== "boolean" || !Number.isInteger(c.runs) || typeof c.viaIR !== "boolean" || typeof c.evmVersion !== "string") {
    errs.push("compiler block incomplete");
  }
  const entries = Object.entries(dep.contracts ?? {});
  if (entries.length === 0) errs.push("no contracts");
  for (const [name, e] of entries) {
    if (!e || typeof e !== "object" || !ADDR.test(e.address ?? "")) errs.push(`${name}: address`);
    else {
      if (!TX.test(e.deployTx ?? "")) errs.push(`${name}: deployTx missing (run build-hashes.mjs --update-deployment)`);
      if (!Number.isInteger(e.block) || e.block < 0) errs.push(`${name}: block missing`);
    }
  }
  return errs;
}

function parseArgs(argv) {
  const a = { dir: "deployments", check: false };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === "--chain") a.chain = Number(argv[++i]);
    else if (k === "--dir") a.dir = argv[++i];
    else if (k === "--check") a.check = true;
    else throw new AssembleError(`unknown argument ${k}`);
  }
  if (!Number.isInteger(a.chain) || a.chain <= 0) throw new AssembleError("usage: assemble-deployments.mjs --chain <id> [--dir deployments] [--check]");
  return a;
}

function main() {
  const a = parseArgs(process.argv.slice(2));
  const dir = resolve(a.dir);
  const file = join(dir, `${a.chain}.json`);
  if (a.check) {
    if (!existsSync(file)) throw new AssembleError(`${file} not found`);
    const errs = validate(readJson(file), a.chain);
    if (errs.length) {
      console.error(errs.join("\n"));
      process.exit(1);
    }
    console.log(`${file}: complete (${Object.keys(readJson(file).contracts).length} contracts)`);
    return;
  }
  const existing = existsSync(file) ? readJson(file) : null;
  const dep = assemble(a.chain, loadStages(dir, a.chain), existing);
  const launchFile = join(dir, `${a.chain}.launch.json`);
  if (existsSync(launchFile)) mergeStandalone(dep, readJson(launchFile), `${a.chain}.launch.json`);
  writeFileSync(file, `${JSON.stringify(dep, null, 2)}\n`);
  console.log(`${file}: ${Object.keys(dep.contracts).length} contracts from ${Object.keys(dep.stages).join(", ")}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    main();
  } catch (e) {
    console.error(e.message ?? e);
    process.exit(2);
  }
}
