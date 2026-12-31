import { AnaluStore, DomainError } from "@analu/core";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { z } from "zod";
import { buildOpenApiSpec } from "./openapi.js";
import { createAgendaRoutes } from "./routes/agenda.routes.js";
import { createConversationRoutes } from "./routes/conversations.routes.js";
import { createEvalRoutes } from "./routes/eval.routes.js";

export interface CreateAppOptions {
  store?: AnaluStore;
  now?: () => number;
}

export function createApp(options: CreateAppOptions = {}) {
  const nowFn = options.now ?? (() => Date.now());
  const store = options.store ?? new AnaluStore({ dbPath: process.env.ANALU_DB_PATH ?? ":memory:", now: nowFn });

  const app = new Hono();
  app.use("*", cors());

  app.onError((err, c) => {
    if (err instanceof DomainError) {
      return c.json(
        { error: err.code, message: err.message, violations: err.violations },
        err.status as 400 | 404 | 409 | 422,
      );
    }
    if (err instanceof z.ZodError) {
      return c.json({ error: "VALIDATION_ERROR", message: "Dados inválidos.", issues: err.issues }, 400);
    }
    console.error("[analu-api]", err);
    return c.json({ error: "INTERNAL_ERROR", message: "Erro interno inesperado." }, 500);
  });

  app.get("/api/health", (c) =>
    c.json({ ok: true, driver: store.driver, dbPath: store.resolvedPath, nowMs: nowFn() }),
  );

  app.get("/api/openapi.json", (c) => c.json(buildOpenApiSpec()));

  app.get("/api/docs", (c) =>
    c.html(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Clínica Analu API</title>
<style>body{font-family:system-ui,sans-serif;background:#F6F4EE;color:#16211B;max-width:780px;margin:40px auto;padding:0 20px;line-height:1.5}
code{font-family:ui-monospace,monospace;background:#EAE5DA;padding:2px 6px;border-radius:4px}
a{color:#1D6B52}</style></head><body>
<h1>Clínica Analu API</h1><p>Especificação completa em <a href="/api/openapi.json">/api/openapi.json</a>.</p>
<ul><li><code>GET /api/clinic</code></li><li><code>GET /api/availability</code></li><li><code>GET/POST /api/appointments</code></li>
<li><code>PATCH/DELETE /api/appointments/:id</code></li><li><code>GET /api/eval/context-diff</code></li>
<li><code>POST /conversations</code>, <code>POST /conversations/:id/messages</code> (204 pós-handoff), <code>GET /conversations/:id/outcome</code></li></ul>
</body></html>`),
  );

  app.route("/", createAgendaRoutes(store, nowFn));
  app.route("/", createEvalRoutes(store, nowFn));
  app.route("/", createConversationRoutes(store, nowFn));

  return app;
}

const defaultApp = createApp();
export type AppType = typeof defaultApp;
export { defaultApp };
