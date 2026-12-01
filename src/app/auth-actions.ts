"use server";
import { redirect } from "next/navigation";
import { db } from "@/lib/server/db";
import { createUser, endSession, startSession, userCount, verifyPassword } from "@/lib/server/auth";

// naive in-memory throttle against brute force
const attempts = new Map<string, { n: number; until: number }>();

export async function setupAction(_: unknown, form: FormData) {
  if (userCount() > 0) return { error: "Un compte existe déjà. Connectez-vous." };
  const email = String(form.get("email") ?? "").trim();
  const name = String(form.get("name") ?? "").trim() || "Investisseur";
  const pw = String(form.get("password") ?? "");
  if (!/^[^@\s]+@[^@\s]+$/.test(email)) return { error: "Adresse e-mail invalide." };
  if (pw.length < 10) return { error: "Le mot de passe doit contenir au moins 10 caractères." };
  const id = createUser(email, name, pw);
  await startSession(id);
  redirect("/");
}

export async function loginAction(_: unknown, form: FormData) {
  const email = String(form.get("email") ?? "").toLowerCase().trim();
  const pw = String(form.get("password") ?? "");
  const a = attempts.get(email);
  if (a && a.until > Date.now()) return { error: "Trop de tentatives. Réessayez dans une minute." };
  const u = db().prepare("SELECT id, password_hash FROM users WHERE email = ?").get(email) as { id: number; password_hash: string } | undefined;
  if (!u || !verifyPassword(pw, u.password_hash)) {
    const n = (a?.n ?? 0) + 1;
    attempts.set(email, { n, until: n >= 5 ? Date.now() + 60e3 : 0 });
    return { error: "Identifiants incorrects." };
  }
  attempts.delete(email);
  await startSession(u.id);
  redirect("/");
}

export async function logoutAction() {
  await endSession();
  redirect("/login");
}
