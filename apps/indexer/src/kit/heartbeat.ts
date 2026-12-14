// Services publish their status report to `service_heartbeats` (read by the api's /v1/status).
import type { Db } from "../db";
import { serviceHeartbeats } from "../schema";

export async function writeHeartbeat(db: Db, service: string, status: unknown): Promise<void> {
  const row = { service, status: JSON.parse(JSON.stringify(status, (_k, v) => (typeof v === "bigint" ? v.toString() : v))), updatedAt: new Date() };
  await db.insert(serviceHeartbeats).values(row).onConflictDoUpdate({ target: serviceHeartbeats.service, set: row });
}
