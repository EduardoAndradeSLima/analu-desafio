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

  app.get("/api/openapi.json", () =>
    new Response(JSON.stringify(buildOpenApiSpec(), null, 2), {
      status: 200,
      headers: { "content-type": "application/json; charset=utf-8" },
    }),
  );

  app.get("/api/docs", (c) =>
    c.html(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Clínica Analu · Documentação OpenAPI 3.1</title>
<style>
  html,body{margin:0;padding:0;background:#F6F4EE;color:#16211B;font-family:system-ui,-apple-system,sans-serif}
  .analu-bar{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 20px;background:#F6F4EE;border-bottom:1px solid #DDD7CB;font-size:13px}
  .analu-bar a{color:#1D6B52;text-decoration:none;font-weight:600}
  .analu-bar a:hover{text-decoration:underline}
  .analu-meta{color:#5B655E;font-family:ui-monospace,SFMono-Regular,monospace;font-size:12px}
  .analu-links{display:flex;align-items:center;gap:16px}
</style></head><body>
<div class="analu-bar">
  <span class="analu-meta">Clínica Analu · OpenAPI 3.1</span>
  <div class="analu-links">
    <a href="/api/openapi.json">JSON bruto</a>
    <a href="/">← Voltar para Agenda</a>
  </div>
</div>
<script id="api-reference" data-url="/api/openapi.json" data-configuration='{"theme":"default","darkMode":false,"hideModels":false,"defaultHttpClient":{"targetKey":"shell","clientKey":"curl"}}'></script>
<script src="https://cdn.jsdelivr.net/npm/@scalar/api-reference"></script>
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
