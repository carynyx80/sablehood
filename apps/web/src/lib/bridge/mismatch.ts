// A deposit-address mismatch seen in this browser is kept locally so /status can show it too. Nothing is
// sent anywhere: the page has no endpoint to report to, and the address must not be used either way.
const KEY = "bridge:address-mismatch";

export interface MismatchReport {
  chainId: number;
  index: number;
  onChain: string;
  derived: string | null;
  at: string;
}

export function recordMismatch(r: MismatchReport): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(r));
  } catch {
    // storage unavailable: the bridge page still shows the error
  }
}

export function readMismatch(): MismatchReport | null {
  try {
    const v = window.localStorage.getItem(KEY);
    if (!v) return null;
    const r = JSON.parse(v) as MismatchReport;
    return typeof r.index === "number" && typeof r.onChain === "string" ? r : null;
  } catch {
    return null;
  }
}

export function clearMismatch(): void {
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    // nothing to clear
  }
}
