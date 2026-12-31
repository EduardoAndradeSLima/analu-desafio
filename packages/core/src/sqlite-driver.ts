import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createRequire } from "node:module";

export interface SqlStatement {
  run(...params: unknown[]): { changes: number | bigint };
  get(...params: unknown[]): Record<string, unknown> | undefined;
  all(...params: unknown[]): Array<Record<string, unknown>>;
}

export interface SqliteDatabase {
  exec(sql: string): void;
  prepare(sql: string): SqlStatement;
  close(): void;
}

export interface OpenSqliteResult {
  db: SqliteDatabase;
  resolvedPath: string;
  driver: "node:sqlite" | "bun:sqlite";
}

function tryOpenNodeSqlite(dbPath: string): SqliteDatabase {
  const req = createRequire(import.meta.url);
  const mod = req("node:sqlite") as {
    DatabaseSync: new (filePath: string) => SqliteDatabase;
  };
  return new mod.DatabaseSync(dbPath);
}

function tryOpenBunSqlite(dbPath: string): SqliteDatabase {
  const req = createRequire(import.meta.url);
  const mod = req("bun:sqlite") as {
    Database: new (filePath: string) => {
      exec(sql: string): void;
      query(sql: string): SqlStatement;
      close(): void;
    };
  };
  const raw = new mod.Database(dbPath);
  return {
    exec: (sql) => raw.exec(sql),
    prepare: (sql) => raw.query(sql),
    close: () => raw.close(),
  };
}

function ensureWritablePath(preferredPath: string): string {
  if (preferredPath === ":memory:") return ":memory:";
  try {
    const dir = path.dirname(preferredPath);
    fs.mkdirSync(dir, { recursive: true });
    fs.accessSync(dir, fs.constants.W_OK);
    return preferredPath;
  } catch {
    return path.join(os.tmpdir(), "analu.sqlite");
  }
}

export function openSqlite(preferredPath = ":memory:"): OpenSqliteResult {
  const isBun = typeof (globalThis as { Bun?: unknown }).Bun !== "undefined";
  const resolvedPath = ensureWritablePath(preferredPath);

  let db: SqliteDatabase;
  let driver: "node:sqlite" | "bun:sqlite";

  if (isBun) {
    db = tryOpenBunSqlite(resolvedPath);
    driver = "bun:sqlite";
  } else {
    db = tryOpenNodeSqlite(resolvedPath);
    driver = "node:sqlite";
  }

  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA busy_timeout = 5000;");
  if (resolvedPath !== ":memory:") {
    try {
      db.exec("PRAGMA journal_mode = WAL;");
    } catch {
      // Fallback silencioso para ambientes serverless com filesystem restrito
    }
    db.exec("PRAGMA synchronous = NORMAL;");
  }

  return { db, resolvedPath, driver };
}
