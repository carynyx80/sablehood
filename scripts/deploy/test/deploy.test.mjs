// node --test scripts/deploy/test
// Checks the committed deploy configuration (deploy/*.env) against the owner's decisions and the shared config,
// and the deployments-file assembler. No dependencies.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { assemble, validate, AssembleError } from "../assemble-deployments.mjs";

const ROOT = new URL("../../..", import.meta.url).pathname;
const COMPANY = "0x54d6A3C2cED47946CD7659C9adc28E6239370d16";

/** KEY=value lines of a bash-sourced env file (comments and blank lines skipped; simple quotes removed). */
function parseEnv(file) {
  const out = {};
  for (const raw of readFileSync(join(ROOT, file), "utf8").split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line);
    assert.ok(m, `${file}: not a KEY=value line: ${line}`);
    out[m[1]] = m[2].replace(/^"(.*)"$/, "$1");
  }
  return out;
}

const NETS = [
  { file: "deploy/robinhood-mainnet.env", chainId: "4663" },
  { file: "deploy/robinhood-testnet.env", chainId: "46630" },
];

for (const { file, chainId } of NETS) {
  test(`${file}: chain, fee recipient, no secrets, nothing unverified filled in`, () => {
    const env = parseEnv(file);
    const text = readFileSync(join(ROOT, file), "utf8");
    assert.equal(env.CHAIN_ID, chainId);
    assert.equal(env.FEE_RECIPIENT, COMPANY, "fee recipient is the company address");
    // RPC and explorer are the values recorded (unverified) in packages/config/src/chains.ts
    const chains = readFileSync(join(ROOT, "packages/config/src/chains.ts"), "utf8");
    const block = chains.slice(chains.indexOf(`${chainId}: {`));
    assert.equal(env.RPC_PUBLIC, /publicRpc: \{ value: "([^"]+)"/.exec(block)[1]);
    assert.equal(env.EXPLORER_URL, /explorer: \{ value: "([^"]+)"/.exec(block)[1]);
    assert.match(text, /\[VERIFY V1\] public RPC/);
    // no secret material of any kind
    for (const [k, v] of Object.entries(env)) {
      assert.doesNotMatch(k, /KEY|SECRET|MNEMONIC|PASSWORD|TOKEN|PRIVATE/, `${k} looks like a secret`);
      assert.doesNotMatch(v, /^(0x)?[0-9a-fA-F]{64}$/, `${k} holds a 32-byte hex value`);
      assert.doesNotMatch(v, /[xt]prv/, `${k} holds an extended private key`);
    }
    for (const people of ["MULTISIG_OWNERS", "GUARDIAN_ROOT", "CUSTODY_XPUBS", "BTC_CHECKPOINT_HEADER"]) {
      assert.equal(env[people], undefined, `${people} is a GitHub environment variable, not committed config`);
    }
    // [VERIFY] values are never guessed: stage 3 inputs stay unset until verified
    assert.equal(env.SEQUENCER_FEED, undefined);
    assert.equal(env.MIN_EXECUTION_FEE, undefined);
    assert.equal(env.MARKET_COUNT, "0");
  });

  test(`${file}: [DEFAULT] values mirror packages/config/src/risk.ts and brand.ts`, () => {
    const env = parseEnv(file);
    const risk = readFileSync(join(ROOT, "packages/config/src/risk.ts"), "utf8");
    const brand = readFileSync(join(ROOT, "packages/config/src/brand.ts"), "utf8");
    const HOUR = 3600;
    const DAY = 24 * HOUR;
    const val = (key) => {
      const m = new RegExp(`\\b${key}: b\\(([^,]+),`).exec(risk);
      assert.ok(m, `risk.ts ${key}`);
      return String(Function("HOUR", "DAY", `return ${m[1].replace(/_/g, "")}`)(HOUR, DAY));
    };
    assert.equal(env.BRIDGE_MIN_CONF, val("minConf"));
    assert.equal(env.BRIDGE_MIN_DEPOSIT_SATS, val("minDepositSats"));
    assert.equal(env.BRIDGE_PER_DEPOSIT_CAP_SATS, val("perDepositCapSats"));
    assert.equal(env.BRIDGE_MINT_LIMIT_24H_SATS, val("mintLimitPer24hSats"));
    assert.equal(env.BRIDGE_GLOBAL_SUPPLY_CAP_SATS, val("globalSupplyCapSats"));
    assert.equal(env.BRIDGE_MIN_WITHDRAWAL_SATS, val("minWithdrawalSats"));
    assert.equal(env.BRIDGE_PAYOUT_SLA_SEC, val("payoutSlaSec"));
    assert.equal(env.BRIDGE_PAUSE_EXPIRY_SEC, val("pauseExpirySec"));
    assert.equal(env.RESERVES_MAX_ATTESTATION_AGE_SEC, val("maxAttestationAgeSec"));
    assert.equal(env.GOV_STANDARD_DELAY_SEC, val("timelockSec"));
    assert.equal(env.GOV_BRIDGE_UNPAUSE_DELAY_SEC, val("bridgeUnpauseTimelockSec"));
    assert.equal(env.CUSTODY_THRESHOLD, /custodyThreshold: \{ m: (\d+)/.exec(risk)[1]);
    assert.equal(env.SATS_NAME, /satsToken: \{ name: "([^"]+)"/.exec(brand)[1]);
    assert.equal(env.SATS_SYMBOL, /satsToken: \{[^}]*symbol: "([^"]+)"/.exec(brand)[1]);
    assert.equal(env.LP_NAME, /lpToken: \{ name: "([^"]+)"/.exec(brand)[1]);
    assert.equal(env.LP_SYMBOL, /lpToken: \{[^}]*symbol: "([^"]+)"/.exec(brand)[1]);
  });
}

test("mainnet env pins Bitcoin mainnet", () => {
  assert.equal(parseEnv("deploy/robinhood-mainnet.env").BTC_NETWORK, "mainnet");
});

// ---------------------------------------------------------------- assembler

const A = (n) => `0x${n.toString(16).padStart(40, "0")}`;
const compiler = { solc: "0.8.26", optimizer: true, optimizerRuns: 10000, viaIR: false, evmVersion: "cancun" };
const stage = (extra) => ({ chainId: 46630, gitCommit: "0123456789abcdef", script: "s", scriptBlock: 1, compiler, ...extra });
const governance = stage({
  plan: { deployer: A(0xd), baseNonce: 0 },
  contracts: { SableMultisig: A(1), WotsVerifier: A(2), SableGovernor: A(3) },
  predicted: { SableVault: A(6) },
  allowlist: [{ target: A(5), selector: "0x2fb8ff97", delayClass: 0 }],
  params: { multisigOwners: [A(0xa), A(0xb)], multisigThreshold: 2, guardianRoot: `0x${"11".repeat(32)}`, standardDelay: 172800, bridgeUnpauseDelay: 86400, feeRecipient: COMPANY },
});
const stage1 = stage({
  contracts: { WotsVerifier: A(2), EcdsaVerifier: A(4), SableVerifierRouter: A(5), SableVault: A(6), SableKeys: A(7) },
  params: { routerAdmin: A(3), vaultOwner: A(1) },
});

test("assemble: merges stages into the services' shape with roles", () => {
  const d = assemble(46630, { governance, stage1 });
  assert.equal(d.chainId, 46630);
  assert.deepEqual(d.compiler, { version: "0.8.26", optimizer: true, runs: 10000, viaIR: false, evmVersion: "cancun" });
  assert.equal(Object.keys(d.contracts).length, 7);
  assert.deepEqual(d.contracts.SableVault, { address: A(6) });
  assert.equal(d.roles.routerAdmin, A(3));
  assert.equal(d.roles.vaultOwner, A(1));
  assert.equal(d.roles.feeRecipient, undefined, "fee recipient is recorded from stage 3 only");
  // deploy tx and block are not invented
  assert.ok(validate(d, 46630).some((e) => e.includes("deployTx missing")));
});

test("assemble: keeps recorded deployTx/block for unchanged addresses only", () => {
  const existing = {
    contracts: {
      SableMultisig: { address: A(1), deployTx: `0x${"ab".repeat(32)}`, block: 10 },
      SableGovernor: { address: A(99), deployTx: `0x${"cd".repeat(32)}`, block: 11 },
    },
  };
  const d = assemble(46630, { governance }, existing);
  assert.equal(d.contracts.SableMultisig.deployTx, `0x${"ab".repeat(32)}`);
  assert.equal(d.contracts.SableMultisig.block, 10);
  assert.equal(d.contracts.SableGovernor.deployTx, undefined);
});

test("assemble: refuses out-of-order stages and conflicting addresses", () => {
  assert.throws(() => assemble(46630, { stage1 }), AssembleError);
  assert.throws(() => assemble(46630, { governance, stage1: { ...stage1, contracts: { ...stage1.contracts, WotsVerifier: A(9) } } }), /two addresses/);
  assert.throws(() => assemble(46630, { governance, stage1: { ...stage1, compiler: { ...compiler, optimizerRuns: 200 } } }), /compiler settings differ/);
});

test("validate: a complete file passes", () => {
  const d = assemble(46630, { governance, stage1 });
  let i = 1;
  for (const e of Object.values(d.contracts)) {
    e.deployTx = `0x${String(i).padStart(64, "0")}`;
    e.block = i++;
  }
  assert.deepEqual(validate(d, 46630), []);
  assert.ok(validate({ ...d, commit: "abc" }, 46630).length > 0);
});
