// Postgres access (Drizzle). Production uses node-postgres; tests can use PGlite (same Drizzle API).
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import pg from "pg";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import * as schema from "./schema";

export type Schema = typeof schema;
export type Db = PgDatabase<PgQueryResultHKT, Schema>;

export interface DbHandle {
  db: Db;
  close(): Promise<void>;
  kind: "postgres" | "pglite";
}

export function openPostgres(url: string): DbHandle {
  const pool = new pg.Pool({ connectionString: url, max: 5, connectionTimeoutMillis: 5_000, idleTimeoutMillis: 30_000 });
  // An idle-client error (e.g. the server restarted) must not crash the process; queries will reconnect.
  pool.on("error", () => undefined);
  const db = drizzle(pool, { schema }) as unknown as Db;
  return { db, kind: "postgres", close: () => pool.end() };
}

/** In-process Postgres (PGlite) for tests and local runs without a server. Dev dependency only. */
export async function openPglite(): Promise<DbHandle> {
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle: drizzlePglite } = await import("drizzle-orm/pglite");
  const client = new PGlite();
  const db = drizzlePglite(client, { schema }) as unknown as Db;
  return { db, kind: "pglite", close: () => client.close() };
}

/** Directory of the committed Drizzle migrations (works from src/ in tests and dist/ in the bundle). */
export function migrationsDir(): string {
  if (process.env.MIGRATIONS_DIR) return resolve(process.env.MIGRATIONS_DIR);
  const here = dirname(fileURLToPath(import.meta.url));
  for (const c of [join(here, "../drizzle"), join(here, "../../drizzle"), join(here, "../../indexer/drizzle")]) {
    if (existsSync(join(c, "meta/_journal.json"))) return c;
  }
  throw new Error("migrations folder not found; set MIGRATIONS_DIR");
}

export async function migrateDb(h: DbHandle): Promise<void> {
  const migrationsFolder = migrationsDir();
  if (h.kind === "pglite") {
    const { migrate: migratePglite } = await import("drizzle-orm/pglite/migrator");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await migratePglite(h.db as any, { migrationsFolder });
  } else {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await migrate(h.db as any, { migrationsFolder });
  }
}

/** Round-trip check for /status. */
export async function pingDb(db: Db, timeoutMs = 3_000): Promise<{ ok: boolean; latencyMs?: number; error?: string }> {
  const t0 = Date.now();
  try {
    await Promise.race([
      db.execute(sql`select 1`),
      new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), timeoutMs)),
    ]);
    return { ok: true, latencyMs: Date.now() - t0 };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message.split("\n")[0] : "error" };
  }
}

export { schema };
