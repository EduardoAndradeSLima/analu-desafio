import { serve } from "@hono/node-server";
import { AnaluStore } from "@analu/core";
import { createApp } from "./app.js";

const port = Number(process.env.PORT ?? 8787);
const dbPath = process.env.ANALU_DB_PATH ?? "./analu-server.sqlite";
const store = new AnaluStore({ dbPath });
const app = createApp({ store });

serve({ fetch: app.fetch, port }, (info) => {
  console.log(`Clinica Analu API ouvindo em http://localhost:${info.port} (sqlite=${store.resolvedPath})`);
});
