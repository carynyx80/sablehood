// zod env validation helpers. Every service validates its env at boot and exits with a clear message.
import { z } from "zod";

export class EnvError extends Error {
  constructor(public readonly service: string, public readonly problems: string[]) {
    super(`${service}: invalid environment\n${problems.map((p) => `  - ${p}`).join("\n")}`);
    this.name = "EnvError";
  }
}

const empty = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);

/** Treat empty strings as unset (Railway leaves declared-but-empty variables as ""). */
export const opt = <T extends z.ZodTypeAny>(schema: T) => z.preprocess(empty, schema.optional());
export const req = <T extends z.ZodTypeAny>(schema: T) => z.preprocess(empty, schema);

export const httpUrl = z
  .string()
  .url()
  .refine((u) => /^https?:\/\//.test(u), "must be an http(s) URL");
export const postgresUrl = z
  .string()
  .refine((u) => /^postgres(ql)?:\/\//.test(u), "must be a postgres:// URL");
const intString = (msg: string) => z.string().trim().regex(/^\d+$/, msg).transform((v) => Number(v));
export const chainId = intString("must be a positive integer").refine((n) => n > 0 && Number.isSafeInteger(n), "must be a positive integer");
export const blockNumber = intString("must be a non-negative integer block number").refine(Number.isSafeInteger, "too large");
export const port = intString("must be a TCP port").refine((n) => n >= 1 && n <= 65535, "must be a TCP port");
export const positiveInt = (max: number) => intString("must be a positive integer").refine((n) => n >= 1 && n <= max, `must be between 1 and ${max}`);
/** `def` when unset/empty, else validated by `schema`. */
export const withDefault = <T extends z.ZodTypeAny>(schema: T, def: string) => z.preprocess((v) => (v === undefined || v === "" ? def : v), schema);
export const privateKey = z
  .string()
  .regex(/^0x[0-9a-fA-F]{64}$/, "must be a 0x-prefixed 32-byte hex private key")
  .transform((s) => s as `0x${string}`);
export const gwei = z.string().trim().regex(/^\d+(\.\d+)?$/, "must be a decimal number of gwei").transform(Number).refine((n) => n > 0 && n <= 100_000, "must be > 0 and <= 100000");
export const wei = z
  .string()
  .regex(/^\d+$/, "must be an integer amount of wei")
  .transform((s) => BigInt(s));

/** Parse `env` with `schema`; on failure throw EnvError naming every bad variable (never its value). */
export function parseEnv<T extends z.ZodTypeAny>(service: string, schema: T, env: Record<string, string | undefined>): z.infer<T> {
  const r = schema.safeParse(env);
  if (r.success) return r.data;
  const problems = r.error.issues.map((i) => {
    const name = i.path.join(".") || "(env)";
    const msg = i.code === "invalid_type" && i.received === "undefined" ? "is required but not set" : i.message;
    return `${name}: ${msg}`;
  });
  throw new EnvError(service, problems);
}

/** Boot helper: parse or print the problems to stderr and exit(1). */
export function loadEnvOrExit<T extends z.ZodTypeAny>(service: string, schema: T, env = process.env): z.infer<T> {
  try {
    return parseEnv(service, schema, env);
  } catch (e) {
    if (e instanceof EnvError) {
      process.stderr.write(`${e.message}\nSee apps/${service}/.env.example and docs/phases/services.md.\n`);
      process.exit(1);
    }
    throw e;
  }
}
