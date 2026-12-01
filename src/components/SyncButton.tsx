"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { RefreshCw } from "lucide-react";

export function SyncButton({ job, label = "Actualiser", small }: { job: string; label?: string; small?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const router = useRouter();
  return (
    <span className="inline-flex items-center gap-2">
      <button
        onClick={async () => {
          setBusy(true);
          setMsg(null);
          const r = await fetch("/api/sync", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ job }) });
          const j = await r.json().catch(() => ({}));
          const errs = Object.values(j as Record<string, { status: string; message: string }>).filter((x) => x?.status && x.status !== "ok");
          setMsg(errs.length ? errs.map((e) => `${e.status} : ${e.message}`).join(" · ").slice(0, 200) : null);
          setBusy(false);
          router.refresh();
        }}
        disabled={busy}
        className={`inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface hover:border-line-strong text-ink-2 hover:text-ink transition-colors disabled:opacity-60 ${small ? "h-7 px-2 text-[12px]" : "h-9 px-3 text-[13px]"}`}
      >
        <RefreshCw size={small ? 12 : 14} className={busy ? "animate-spin" : ""} />
        {busy ? "Synchronisation…" : label}
      </button>
      {msg && <span className="text-[11.5px] text-warn max-w-xs truncate" title={msg}>{msg}</span>}
    </span>
  );
}
