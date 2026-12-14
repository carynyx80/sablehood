// Minimal HTTP server for worker services: GET /healthz (liveness), GET /status (service report),
// plus optional extra routes. Railway health checks hit /healthz.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { Logger } from "./log";

export type Handler = (req: IncomingMessage, body: unknown) => Promise<{ status: number; body: unknown }>;

export interface HealthServerOptions {
  service: string;
  port: number;
  log: Logger;
  status: () => unknown | Promise<unknown>;
  routes?: Record<string, Handler>; // key: "POST /relay/cancel"
  maxBodyBytes?: number;
}

const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
};

export function startHealthServer(o: HealthServerOptions): Promise<Server> {
  const started = Date.now();
  const max = o.maxBodyBytes ?? 16_384;
  const server = createServer(async (req, res) => {
    const path = (req.url ?? "/").split("?")[0];
    try {
      if (req.method === "GET" && path === "/healthz") {
        return json(res, 200, { ok: true, service: o.service, uptimeSec: Math.round((Date.now() - started) / 1000) });
      }
      if (req.method === "GET" && path === "/status") return json(res, 200, await o.status());
      const route = o.routes?.[`${req.method} ${path}`];
      if (!route) return json(res, 404, { error: "not-found" });
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const c of req) {
        size += (c as Buffer).length;
        if (size > max) return json(res, 413, { error: "body-too-large" });
        chunks.push(c as Buffer);
      }
      let body: unknown = undefined;
      if (chunks.length) {
        try {
          body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        } catch {
          return json(res, 400, { error: "invalid-json" });
        }
      }
      const out = await route(req, body);
      return json(res, out.status, out.body);
    } catch (e) {
      o.log.error("http handler failed", { path, err: e });
      return json(res, 500, { error: "internal" });
    }
  });
  return new Promise((resolve) => server.listen(o.port, "0.0.0.0", () => resolve(server)));
}
