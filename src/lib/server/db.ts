import "server-only";
import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { SCHEMA, MIGRATIONS } from "./schema";

/**
 * Single SQLite database (WAL mode) — zero-ops persistence for a personal
 * research platform. All access goes through this module so the storage
 * engine can be swapped for PostgreSQL (see docs/ARCHITECTURE.md §6).
 */
const DATA_DIR = process.env.MONARCH_DATA_DIR ?? path.join(process.cwd(), "data");

declare global {
   
  var __monarchDb: Database.Database | undefined;
}

export function dataDir(...parts: string[]) {
  const p = path.join(DATA_DIR, ...parts);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  return p;
}

function open(): Database.Database {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const db = new Database(process.env.MONARCH_DB_PATH ?? path.join(DATA_DIR, "monarch.db"));
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  db.exec(SCHEMA);
  const v = db.pragma("user_version", { simple: true }) as number;
  for (let i = v; i < MIGRATIONS.length; i++) {
    db.exec(MIGRATIONS[i]);
    db.pragma(`user_version = ${i + 1}`);
  }
  return db;
}

export function db(): Database.Database {
  if (!globalThis.__monarchDb) globalThis.__monarchDb = open();
  return globalThis.__monarchDb;
}

export const nowIso = () => new Date().toISOString();
