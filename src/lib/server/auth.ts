import "server-only";
import crypto from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { db, nowIso } from "./db";
import { PUBLIC_DEMO } from "@/lib/demo";

export const SESSION_COOKIE = "monarch_session";
const SESSION_DAYS = 30;

export type User = { id: number; email: string; name: string; last_seen_at: string | null; prev_seen_at: string | null };

export function hashPassword(pw: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString("base64")}$${hash.toString("base64")}`;
}

export function verifyPassword(pw: string, stored: string): boolean {
  const [alg, s, h] = stored.split("$");
  if (alg !== "scrypt") return false;
  const hash = crypto.scryptSync(pw, Buffer.from(s, "base64"), 64, { N: 16384, r: 8, p: 1 });
  const expected = Buffer.from(h, "base64");
  return expected.length === hash.length && crypto.timingSafeEqual(hash, expected);
}

export function userCount(): number {
  return (db().prepare("SELECT COUNT(*) n FROM users").get() as { n: number }).n;
}

export function createUser(email: string, name: string, password: string): number {
  return Number(db().prepare("INSERT INTO users (email, name, password_hash, created_at) VALUES (?,?,?,?)").run(email.toLowerCase().trim(), name.trim(), hashPassword(password), nowIso()).lastInsertRowid);
}

export async function startSession(userId: number) {
  const id = crypto.randomBytes(32).toString("base64url");
  const exp = new Date(Date.now() + SESSION_DAYS * 86400e3);
  db().prepare("INSERT INTO sessions (id, user_id, created_at, expires_at) VALUES (?,?,?,?)").run(sha(id), userId, nowIso(), exp.toISOString());
  (await cookies()).set(SESSION_COOKIE, id, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production" && process.env.MONARCH_INSECURE_COOKIE !== "1", path: "/", expires: exp });
}

const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

export async function endSession() {
  const c = await cookies();
  const v = c.get(SESSION_COOKIE)?.value;
  if (v) db().prepare("DELETE FROM sessions WHERE id = ?").run(sha(v));
  c.delete(SESSION_COOKIE);
}

/** In public demo mode every visitor shares one read-only visitor identity. */
function demoUser(): User {
  const d = db();
  let u = d.prepare("SELECT id, email, name, last_seen_at, prev_seen_at FROM users WHERE email = 'visiteur@demo.monarch'").get() as User | undefined;
  if (!u) {
    d.prepare("INSERT OR IGNORE INTO users (email, name, password_hash, created_at) VALUES ('visiteur@demo.monarch', 'Visiteur', 'disabled', ?)").run(nowIso());
    u = d.prepare("SELECT id, email, name, last_seen_at, prev_seen_at FROM users WHERE email = 'visiteur@demo.monarch'").get() as User;
  }
  return u;
}

export async function currentUser(): Promise<User | null> {
  if (PUBLIC_DEMO) return demoUser();
  const v = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!v) return null;
  const row = db()
    .prepare("SELECT u.id, u.email, u.name, u.last_seen_at, u.prev_seen_at, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?")
    .get(sha(v)) as (User & { expires_at: string }) | undefined;
  if (!row || row.expires_at < nowIso()) return null;
  return row;
}

/** For server components / route handlers. Tracks "new since last visit" (30-min session gap). */
export async function requireUser(): Promise<User> {
  const u = await currentUser();
  if (!u) redirect(userCount() ? "/login" : "/setup");
  const now = nowIso();
  if (!u.last_seen_at || Date.parse(now) - Date.parse(u.last_seen_at) > 30 * 60e3) {
    db().prepare("UPDATE users SET prev_seen_at = last_seen_at, last_seen_at = ? WHERE id = ?").run(now, u.id);
    u.prev_seen_at = u.last_seen_at;
  } else {
    db().prepare("UPDATE users SET last_seen_at = ? WHERE id = ?").run(now, u.id);
  }
  return u;
}

/** For API routes: returns user or null (caller replies 401). */
export async function apiUser(): Promise<User | null> {
  return currentUser();
}

export function getSetting(userId: number, key: string, fallback: string) {
  const r = db().prepare("SELECT value FROM settings WHERE user_id=? AND key=?").get(userId, key) as { value: string } | undefined;
  return r?.value ?? fallback;
}
export function setSetting(userId: number, key: string, value: string) {
  db().prepare("INSERT OR REPLACE INTO settings (user_id, key, value) VALUES (?,?,?)").run(userId, key, value);
}
