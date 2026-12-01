"use client";
import { useState } from "react";

export function AccountActions() {
  const [confirmText, setConfirmText] = useState("");
  return (
    <div className="mt-4 grid md:grid-cols-2 gap-4">
      <div className="rounded-xl border border-line bg-surface p-4">
        <div className="text-[14px] font-medium">Exporter mes données (RGPD)</div>
        <p className="text-[12.5px] text-ink-2 mt-1">Watchlist, journal, alertes, analyses IA et métadonnées des documents au format JSON.</p>
        <a href="/api/account?export=1" className="inline-flex mt-3 h-8 px-3 rounded-lg border border-line text-[12.5px] items-center">Télécharger</a>
      </div>
      <div className="rounded-xl border border-down/30 bg-down-soft/40 p-4">
        <div className="text-[14px] font-medium text-down">Supprimer mon compte</div>
        <p className="text-[12.5px] text-ink-2 mt-1">Efface définitivement vos documents (fichiers, pages, index), journal, alertes, analyses et sessions.</p>
        <div className="flex gap-2 mt-3">
          <input value={confirmText} onChange={(e) => setConfirmText(e.target.value)} placeholder="Tapez SUPPRIMER" className="h-8 px-2 rounded-lg border border-line bg-surface text-[12.5px]" />
          <button disabled={confirmText !== "SUPPRIMER"} onClick={async () => { await fetch("/api/account", { method: "DELETE" }); location.href = "/setup"; }} className="h-8 px-3 rounded-lg bg-down text-white text-[12.5px] disabled:opacity-40">Supprimer</button>
        </div>
      </div>
    </div>
  );
}
