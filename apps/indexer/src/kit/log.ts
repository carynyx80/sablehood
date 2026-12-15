// Structured JSON-line logger shared by the services. No PII: values under keys that usually hold wallet
// addresses, Bitcoin scripts/addresses, IPs or user agents are replaced before anything is written
// (section 21: minimal logs, nothing that identifies a user). The service's own hot key is logged as `signer`.
export type Level = "debug" | "info" | "warn" | "error";
const ORDER: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

const PII_KEYS = /^(account|accounts|address|addresses|owner|to|from|recipient|ip|ips|remoteAddress|userAgent|user_agent|script|scripts|btcAddress|btcScript|xpub|xpubs|sig|signature|body)$/i;

export function scrub(value: unknown, depth = 0): unknown {
  if (depth > 6) return "[depth]";
  if (Array.isArray(value)) return value.map((v) => scrub(v, depth + 1));
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Error) return errorMessage(value);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = PII_KEYS.test(k) ? "[redacted]" : scrub(v, depth + 1);
    return out;
  }
  return value;
}

/** Short error text. viem errors carry `shortMessage`; long details (which can include calldata) are dropped. */
export function errorMessage(e: unknown): string {
  if (e && typeof e === "object") {
    const short = (e as { shortMessage?: unknown }).shortMessage;
    if (typeof short === "string") return short.slice(0, 300);
    const msg = (e as { message?: unknown }).message;
    if (typeof msg === "string") return msg.split("\n")[0]!.slice(0, 300);
  }
  return String(e).slice(0, 300);
}

export interface Logger {
  debug(msg: string, fields?: Record<string, unknown>): void;
  info(msg: string, fields?: Record<string, unknown>): void;
  warn(msg: string, fields?: Record<string, unknown>): void;
  error(msg: string, fields?: Record<string, unknown>): void;
  child(fields: Record<string, unknown>): Logger;
}

export function createLogger(
  service: string,
  opts: { level?: Level; sink?: (line: string) => void; base?: Record<string, unknown> } = {},
): Logger {
  const min = ORDER[opts.level ?? ((process.env.LOG_LEVEL as Level | undefined) ?? "info")] ?? ORDER.info;
  const sink = opts.sink ?? ((line: string) => process.stdout.write(line + "\n"));
  const base = opts.base ?? {};
  const write = (level: Level, msg: string, fields?: Record<string, unknown>) => {
    if (ORDER[level] < min) return;
    const rec = { t: new Date().toISOString(), level, service, msg, ...(scrub({ ...base, ...fields }) as object) };
    sink(JSON.stringify(rec));
  };
  return {
    debug: (m, f) => write("debug", m, f),
    info: (m, f) => write("info", m, f),
    warn: (m, f) => write("warn", m, f),
    error: (m, f) => write("error", m, f),
    child: (fields) => createLogger(service, { ...opts, base: { ...base, ...fields } }),
  };
}
