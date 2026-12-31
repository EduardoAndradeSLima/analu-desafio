import path from "node:path";
import { createApp } from "@analu/api";
import { AnaluStore } from "@analu/core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const globalForAnalu = globalThis as unknown as {
  __analuStore?: AnaluStore;
  __analuHonoApp?: ReturnType<typeof createApp>;
};

function getApp() {
  if (!globalForAnalu.__analuHonoApp) {
    const dbPath =
      process.env.ANALU_DB_PATH ??
      path.join(process.cwd(), ".data", "analu.sqlite");
    const store = new AnaluStore({ dbPath });
    globalForAnalu.__analuStore = store;
    globalForAnalu.__analuHonoApp = createApp({ store });
  }
  return globalForAnalu.__analuHonoApp;
}

async function handle(req: Request) {
  return getApp().fetch(req);
}

export const GET = handle;
export const POST = handle;
export const PATCH = handle;
export const DELETE = handle;
export const OPTIONS = handle;
