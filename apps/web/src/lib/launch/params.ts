// Launch form → Pons TokenParams. Limits are Pons' own (PonsV2LaunchDeployer metadata caps; factory creator-tax
// cap read live), checked here so a launch is never sent that the deployer would reject.
import { decodeEventLog, type Log, toHex } from "viem";
import { ponsFactoryAbi } from "./abi";

export const LIMITS = { name: 64, symbol: 16, logo: 512, description: 2048, social: 256 } as const;

export interface LaunchForm {
  name: string;
  symbol: string;
  description: string;
  logo: string;
  twitter: string;
  telegram: string;
  website: string;
  /** Creator tax in percent, as typed ("" means 0). */
  creatorTaxPct: string;
  buybackEnabled: boolean;
}

export type FormError = "name" | "symbol" | "description" | "logo" | "social" | "creatorTax";

export interface TokenParams {
  name: string;
  symbol: string;
  logo: string;
  description: string;
  socials: { twitter: string; telegram: string; discord: string; website: string; farcaster: string };
  creatorFeeRecipient: `0x${string}`;
  creatorTaxBps: number;
  buybackEnabled: boolean;
  expectedEconomics: `0x${string}`;
  salt: `0x${string}`;
}

const bytes = (s: string) => new TextEncoder().encode(s).length;

/** "1.5" → 150 bps. Up to two decimals. Null when not a number. */
export function percentToBps(input: string): number | null {
  const s = input.trim();
  if (s === "") return 0;
  if (!/^\d{1,3}(\.\d{0,2})?$/.test(s)) return null;
  const [w, f = ""] = s.split(".");
  return Number(w) * 100 + Number((f + "00").slice(0, 2));
}

export function validateLaunchForm(f: LaunchForm, maxCreatorTaxBps: number): FormError[] {
  const errs: FormError[] = [];
  const name = f.name.trim();
  const symbol = f.symbol.trim();
  if (bytes(name) < 1 || bytes(name) > LIMITS.name) errs.push("name");
  if (bytes(symbol) < 1 || bytes(symbol) > LIMITS.symbol) errs.push("symbol");
  if (bytes(f.description.trim()) > LIMITS.description) errs.push("description");
  const logo = f.logo.trim();
  if (logo !== "" && (!/^(ipfs|https):\/\/\S+$/.test(logo) || bytes(logo) > LIMITS.logo)) errs.push("logo");
  if ([f.twitter, f.telegram, f.website].some((s) => bytes(s.trim()) > LIMITS.social)) errs.push("social");
  const tax = percentToBps(f.creatorTaxPct);
  if (tax === null || tax < 0 || tax > maxCreatorTaxBps) errs.push("creatorTax");
  return errs;
}

/** A fresh CREATE2 salt. Pons namespaces it by the launching wallet, so only uniqueness matters. */
export function randomSalt(): `0x${string}` {
  return toHex(crypto.getRandomValues(new Uint8Array(32)));
}

/**
 * The TokenParams for a validated form. The creator fee recipient is always the launching wallet, so the user
 * keeps Pons' creator fees and controls; `expectedEconomics` pins the terms the user was shown.
 */
export function buildTokenParams(
  f: LaunchForm,
  creator: `0x${string}`,
  expectedEconomics: `0x${string}`,
  salt: `0x${string}`,
): TokenParams {
  const tax = percentToBps(f.creatorTaxPct);
  if (tax === null) throw new Error("creator tax is not a number");
  return {
    name: f.name.trim(),
    symbol: f.symbol.trim(),
    logo: f.logo.trim(),
    description: f.description.trim(),
    socials: { twitter: f.twitter.trim(), telegram: f.telegram.trim(), discord: "", website: f.website.trim(), farcaster: "" },
    creatorFeeRecipient: creator,
    creatorTaxBps: tax,
    buybackEnabled: f.buybackEnabled,
    expectedEconomics,
    salt,
  };
}

export interface LaunchedEvent {
  token: `0x${string}`;
  curve: `0x${string}`;
  deployer: `0x${string}`;
}

/** The TokenLaunched event emitted by `factory` in a receipt's logs, or null. */
export function findTokenLaunched(logs: readonly Pick<Log, "address" | "data" | "topics">[], factory: `0x${string}`): LaunchedEvent | null {
  for (const log of logs) {
    if (log.address.toLowerCase() !== factory.toLowerCase()) continue;
    try {
      const ev = decodeEventLog({ abi: ponsFactoryAbi, data: log.data, topics: log.topics as never, eventName: "TokenLaunched" });
      return { token: ev.args.token, curve: ev.args.curve, deployer: ev.args.deployer };
    } catch {
      // another event from the same contract
    }
  }
  return null;
}
