// Bitcoin explorer links from NEXT_PUBLIC_BTC_EXPLORERS (comma-separated base URLs). Each base is used with
// the common /tx/<txid> and /address/<address> paths. With none configured, no link is invented.
import { env } from "@/lib/env";

export interface ExplorerLink {
  host: string;
  href: string;
}

const bases = (list: readonly string[] = env.NEXT_PUBLIC_BTC_EXPLORERS) => list.map((b) => b.replace(/\/+$/, ""));
const host = (u: string) => {
  try {
    return new URL(u).host;
  } catch {
    return u;
  }
};

export function txLinks(txidDisplay: string, list?: readonly string[]): ExplorerLink[] {
  return bases(list).map((b) => ({ host: host(b), href: `${b}/tx/${txidDisplay}` }));
}

export function addressLinks(address: string, list?: readonly string[]): ExplorerLink[] {
  return bases(list).map((b) => ({ host: host(b), href: `${b}/address/${address}` }));
}
