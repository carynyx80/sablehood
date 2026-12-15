#!/usr/bin/env node
// Build-hash check (Appendix Q7.6): compares the runtime code deployed on a chain with the local forge
// artifacts, masking immutable references, and writes a JSON record.
//
//   node scripts/build-hashes.mjs --rpc <url> --deployment deployments/<chainId>.json \
//        [--block <n>] [--broadcast <run-latest.json>]... [--out docs/build-hashes.json] [--update-deployment]
//
// - Code is read with eth_getCode at one recorded block: --block, else the highest deploy-receipt block from the
//   forge broadcast file, else the chain head at the time of the run (the chosen block is written out).
// - For each contract: keccak256 of the on-chain runtime code, and keccak256 of the code with every
//   `immutableReferences` range zeroed, compared with the artifact's deployedBytecode masked the same way.
//   The immutable values read from chain are recorded too.
// - The artifact's compiler settings (solc version, optimizer, runs, evmVersion, viaIR) are recorded and checked
//   against the deployment file's `compiler` block.
// - --broadcast may be given several times. Default: every packages/contracts/broadcast/<Script>/<chainId>/
//   run-latest.json that exists for DeployGovernance, DeployStage1, DeployStage2 and DeployStage3.
//   --update-deployment writes each contract's deploy tx hash and block into the deployment file.
// - The deployment file's `contracts` may map a name to an address (stage-file shape) or to
//   { address, deployTx?, block?, artifact? } (the canonical shape the services read, written by
//   scripts/deploy/assemble-deployments.mjs). `artifact` names the forge artifact when it differs from the key
//   (BtcHeaderRelay deployed as BtcHeaderRelayMainnet). In the canonical shape, --update-deployment fills
//   deployTx/block per entry and keeps values already recorded for contracts not in this run's broadcasts.
// Run `forge build --offline` (default profile) in packages/contracts first. Exit code 1 on any mismatch.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { execSync } from "node:child_process";
import { createPublicClient, getAddress, http, keccak256 } from "viem";

const ROOT = resolve(dirname(new URL(import.meta.url).pathname), "..");
const OUT_DIR = join(ROOT, "packages/contracts/out");

function parseArgs(argv) {
  const a = { updateDeployment: false, broadcast: [] };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`missing value for ${k}`);
      return argv[++i];
    };
    if (k === "--rpc") a.rpc = next();
    else if (k === "--deployment") a.deployment = next();
    else if (k === "--block") a.block = BigInt(next());
    else if (k === "--broadcast") a.broadcast.push(next());
    else if (k === "--out") a.out = next();
    else if (k === "--update-deployment") a.updateDeployment = true;
    else throw new Error(`unknown argument ${k}`);
  }
  if (!a.rpc || !a.deployment) {
    throw new Error("usage: build-hashes.mjs --rpc <url> --deployment <file> [--block n] [--broadcast f] [--out f] [--update-deployment]");
  }
  return a;
}

function artifact(name) {
  let p = join(OUT_DIR, `${name}.sol`, `${name}.json`);
  if (!existsSync(p)) {
    // contracts declared in another source file (e.g. BtcHeaderRelayMainnet in BtcHeaderRelay.sol)
    const hits = existsSync(OUT_DIR)
      ? readdirSync(OUT_DIR).filter((d) => existsSync(join(OUT_DIR, d, `${name}.json`))).map((d) => join(OUT_DIR, d, `${name}.json`))
      : [];
    if (hits.length !== 1) throw new Error(`artifact not found (or ambiguous) for ${name} under ${OUT_DIR} (run forge build --offline)`);
    p = hits[0];
  }
  return JSON.parse(readFileSync(p, "utf8"));
}

const DEPLOY_SCRIPTS = ["DeployGovernance", "DeployStage1", "DeployStage2", "DeployStage3"];

/** Address of a `contracts` entry in either shape. */
function entryAddress(v) {
  return typeof v === "string" ? v : v?.address;
}

function hexToBytes(hex) {
  return Buffer.from(hex.replace(/^0x/, ""), "hex");
}

function toHex(buf) {
  return `0x${Buffer.from(buf).toString("hex")}`;
}

/// Zeroes every immutable range; returns { masked, values } (values = on-chain bytes of each range).
function mask(code, immutableReferences) {
  const out = Buffer.from(code);
  const values = {};
  for (const [id, ranges] of Object.entries(immutableReferences ?? {})) {
    for (const { start, length } of ranges) {
      if (start + length > out.length) throw new Error(`immutable range ${start}+${length} beyond code length ${out.length}`);
      const v = toHex(out.subarray(start, start + length));
      if (values[id] !== undefined && values[id] !== v) throw new Error(`immutable ${id} differs between its references`);
      values[id] = v;
      out.fill(0, start, start + length);
    }
  }
  return { masked: out, values };
}

/// Maps AST ids of immutables to "Contract.name" using the ASTs of every src/ artifact (an immutable may be
/// declared in a base contract). Needs `forge build --ast`; without ASTs the ids are reported as ast#<id>.
let immutableNameCache;
function immutableNames() {
  if (immutableNameCache) return immutableNameCache;
  const names = {};
  let current = "";
  const walk = (n) => {
    if (!n || typeof n !== "object") return;
    if (n.nodeType === "ContractDefinition") current = n.name;
    if (n.nodeType === "VariableDeclaration" && n.mutability === "immutable") names[String(n.id)] = `${current}.${n.name}`;
    for (const v of Object.values(n)) {
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === "object") walk(v);
    }
  };
  for (const dir of readdirSync(OUT_DIR)) {
    if (!dir.endsWith(".sol")) continue;
    for (const f of readdirSync(join(OUT_DIR, dir))) {
      if (!f.endsWith(".json")) continue;
      const art = JSON.parse(readFileSync(join(OUT_DIR, dir, f), "utf8"));
      if ((art.ast?.absolutePath ?? "").startsWith("src/")) walk(art.ast);
    }
  }
  immutableNameCache = names;
  return names;
}

function compilerOf(art) {
  const m = art.metadata;
  return {
    solc: m.compiler.version,
    optimizer: m.settings.optimizer.enabled,
    optimizerRuns: m.settings.optimizer.runs,
    evmVersion: m.settings.evmVersion,
    viaIR: m.settings.viaIR === true,
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const depPath = resolve(args.deployment);
  const dep = JSON.parse(readFileSync(depPath, "utf8"));
  const client = createPublicClient({ transport: http(args.rpc) });
  const chainId = await client.getChainId();
  if (BigInt(dep.chainId) !== BigInt(chainId)) {
    throw new Error(`deployment file is for chain ${dep.chainId}, RPC is chain ${chainId}`);
  }

  // Deploy receipts from the forge broadcast files (if any).
  const bPaths = args.broadcast.length
    ? args.broadcast
    : DEPLOY_SCRIPTS.map((s) => join(ROOT, `packages/contracts/broadcast/${s}.s.sol/${chainId}/run-latest.json`));
  const deployTx = {};
  for (const bPath of bPaths) {
    if (!existsSync(bPath)) {
      if (args.broadcast.length) throw new Error(`broadcast file not found: ${bPath}`);
      continue;
    }
    const b = JSON.parse(readFileSync(bPath, "utf8"));
    for (const tx of b.transactions ?? []) {
      if (tx.transactionType !== "CREATE" || !tx.contractAddress) continue;
      const r = (b.receipts ?? []).find((x) => x.transactionHash === tx.hash);
      deployTx[getAddress(tx.contractAddress)] = {
        contractName: tx.contractName,
        txHash: tx.hash,
        block: r ? Number(BigInt(r.blockNumber)) : null,
        from: tx.transaction?.from ? getAddress(tx.transaction.from) : null,
      };
    }
  }

  let block = args.block;
  let blockSource = "--block";
  if (block === undefined) {
    const blocks = Object.values(deployTx).map((t) => t.block).filter((x) => x !== null);
    if (blocks.length) {
      block = BigInt(Math.max(...blocks));
      blockSource = "highest deploy receipt in the forge broadcast file";
    } else {
      block = await client.getBlockNumber();
      blockSource = "chain head at run time";
    }
  }

  const results = {};
  let mismatches = 0;
  const artifactCompiler = {};
  for (const [name, entry] of Object.entries(dep.contracts)) {
    const address = getAddress(entryAddress(entry));
    const art = artifact((typeof entry === "object" && entry.artifact) || name);
    const code = await client.getCode({ address, blockNumber: block });
    if (!code || code === "0x") throw new Error(`${name}: no code at ${address} at block ${block}`);
    const chainCode = hexToBytes(code);
    const artCode = hexToBytes(art.deployedBytecode.object);
    const refs = art.deployedBytecode.immutableReferences ?? {};
    const onChain = mask(chainCode, refs);
    const local = mask(artCode, refs);
    const names = immutableNames();
    const immutables = {};
    for (const [id, v] of Object.entries(onChain.values)) immutables[names[id] ?? `ast#${id}`] = v;
    const match = chainCode.length === artCode.length && onChain.masked.equals(local.masked);
    if (!match) mismatches++;
    artifactCompiler[name] = compilerOf(art);
    results[name] = {
      address,
      deployTx: deployTx[address]?.txHash ?? entry?.deployTx ?? dep.deployTx?.[name]?.txHash ?? null,
      deployBlock: deployTx[address]?.block ?? entry?.block ?? dep.deployTx?.[name]?.block ?? null,
      codeBytes: chainCode.length,
      codeKeccak: keccak256(chainCode),
      maskedCodeKeccak: keccak256(onChain.masked),
      artifactMaskedKeccak: keccak256(local.masked),
      immutables,
      match,
    };
    console.log(`${match ? "MATCH   " : "MISMATCH"} ${name.padEnd(20)} ${address} ${keccak256(onChain.masked)}`);
  }

  // Compiler settings: every artifact must agree, and match the deployment file if it records them.
  const settings = Object.values(artifactCompiler);
  const s0 = settings[0];
  for (const s of settings) {
    if (JSON.stringify(s) !== JSON.stringify(s0)) {
      mismatches++;
      console.error("artifacts were built with different compiler settings");
    }
  }
  if (dep.compiler) {
    const want = dep.compiler;
    const same =
      s0.solc.startsWith(`${want.solc ?? want.version}+`) &&
      s0.optimizer === want.optimizer &&
      s0.optimizerRuns === Number(want.optimizerRuns ?? want.runs) &&
      s0.evmVersion === want.evmVersion &&
      s0.viaIR === want.viaIR;
    if (!same) {
      mismatches++;
      console.error(`compiler settings differ: artifacts ${JSON.stringify(s0)} vs deployment ${JSON.stringify(want)}`);
    }
  }

  let gitCommit = null;
  try {
    gitCommit = execSync("git rev-parse HEAD", { cwd: ROOT, encoding: "utf8" }).trim();
  } catch {
    gitCommit = null;
  }

  const record = {
    chainId,
    block: Number(block),
    blockSource,
    deploymentFile: depPath.startsWith(ROOT) ? depPath.slice(ROOT.length + 1) : depPath,
    deploymentGitCommit: dep.gitCommit || null,
    artifactsGitCommit: gitCommit,
    compiler: s0,
    method:
      "keccak256 of eth_getCode at `block`; maskedCodeKeccak zeroes every deployedBytecode.immutableReferences range and is compared with the forge artifact masked the same way",
    allMatch: mismatches === 0,
    contracts: results,
  };
  const out = args.out ? resolve(args.out) : join(ROOT, "docs/build-hashes.json");
  writeFileSync(out, `${JSON.stringify(record, null, 2)}\n`);
  console.log(`written ${out}`);

  const canonical = Object.values(dep.contracts).some((v) => typeof v === "object");
  if (args.updateDeployment && canonical) {
    const missing = [];
    for (const [name, r] of Object.entries(results)) {
      const e = dep.contracts[name];
      if (r.deployTx) e.deployTx = r.deployTx;
      if (r.deployBlock !== null && r.deployBlock !== undefined) e.block = r.deployBlock;
      if (!e.deployTx || e.block === undefined) missing.push(name);
    }
    const from = Object.values(deployTx).find((t) => t.from)?.from;
    if (from && !dep.deployer) dep.deployer = from;
    writeFileSync(depPath, `${JSON.stringify(dep, null, 2)}\n`);
    console.log(`deploy tx hashes and blocks written to ${depPath}`);
    if (missing.length) {
      console.error(`no deploy receipt for: ${missing.join(", ")} (pass the forge broadcast files with --broadcast)`);
      mismatches++;
    }
  } else if (args.updateDeployment && Object.keys(deployTx).length) {
    dep.deployTx = {};
    for (const [name, r] of Object.entries(results)) dep.deployTx[name] = { txHash: r.deployTx, block: r.deployBlock };
    const from = Object.values(deployTx).find((t) => t.from)?.from;
    if (from) dep.deployer = from;
    writeFileSync(depPath, `${JSON.stringify(dep, null, 2)}\n`);
    console.log(`deploy tx hashes and blocks written to ${depPath}`);
  }

  if (mismatches) {
    console.error(`${mismatches} mismatch(es)`);
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e.message ?? e);
  process.exit(2);
});
