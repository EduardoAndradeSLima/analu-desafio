import fs from "node:fs";
import path from "node:path";
import { defineConfig } from "@playwright/test";

function findCachedChromium(): string | undefined {
  const localAppData = process.env.LOCALAPPDATA;
  if (!localAppData) return undefined;
  const cacheDir = path.join(localAppData, "ms-playwright");
  if (!fs.existsSync(cacheDir)) return undefined;
  const entries = fs
    .readdirSync(cacheDir)
    .filter((name) => /^chromium-\d+$/.test(name))
    .sort()
    .reverse();
  for (const dir of entries) {
    const exe = path.join(cacheDir, dir, "chrome-win64", "chrome.exe");
    const exeAlt = path.join(cacheDir, dir, "chrome-win", "chrome.exe");
    if (fs.existsSync(exe)) return exe;
    if (fs.existsSync(exeAlt)) return exeAlt;
  }
  return undefined;
}

const executablePath = findCachedChromium();

export default defineConfig({
  testDir: "./e2e",
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:3000",
    headless: true,
    viewport: { width: 1440, height: 900 },
    launchOptions: executablePath ? { executablePath } : undefined,
    trace: "retain-on-failure",
  },
  webServer: {
    command: "pnpm start",
    url: "http://127.0.0.1:3000/api/health",
    timeout: 60_000,
    reuseExistingServer: !process.env.CI,
  },
});
