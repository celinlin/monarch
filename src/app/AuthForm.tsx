"use client";
import { useActionState } from "react";

type Action = (s: unknown, f: FormData) => Promise<{ error?: string } | undefined>;

export function AuthForm({ action, mode }: { action: Action; mode: "login" | "setup" }) {
  const [state, run, pending] = useActionState(action, undefined);
  const field = "w-full h-11 px-3.5 rounded-lg bg-surface border border-line text-[15px] placeholder:text-ink-3 focus:border-accent outline-none transition-colors";
  return (
    <form action={run} className="space-y-3.5">
      {mode === "setup" && (
        <label className="block">
          <span className="text-[13px] text-ink-2">Votre prénom</span>
          <input name="name" autoComplete="given-name" className={field + " mt-1"} placeholder="Prénom" />
        </label>
      )}
      <label className="block">
        <span className="text-[13px] text-ink-2">E-mail</span>
        <input name="email" type="email" required autoComplete="email" className={field + " mt-1"} />
      </label>
      <label className="block">
        <span className="text-[13px] text-ink-2">Mot de passe{mode === "setup" ? " (10 caractères minimum)" : ""}</span>
        <input name="password" type="password" required minLength={mode === "setup" ? 10 : 1} autoComplete={mode === "setup" ? "new-password" : "current-password"} className={field + " mt-1"} />
      </label>
      {state?.error && <p role="alert" className="text-[13px] text-down">{state.error}</p>}
      <button disabled={pending} className="w-full h-11 rounded-lg bg-ink text-bg font-medium text-[15px] hover:opacity-90 disabled:opacity-60 transition-opacity">
        {pending ? "…" : mode === "setup" ? "Créer mon espace" : "Se connecter"}
      </button>
    </form>
  );
}
