"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { FileDown, Check } from "lucide-react";

export function ImportFilingButton({ ticker, accession, label, small }: { ticker: string; accession: string; label: string; small?: boolean }) {
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");
  const [msg, setMsg] = useState("");
  const router = useRouter();
  return (
    <span className="inline-flex items-center gap-2">
      <button
        disabled={state === "busy" || state === "done"}
        onClick={async () => {
          setState("busy");
          const r = await fetch("/api/documents/import-sec", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ticker, accession }) });
          const j = await r.json().catch(() => ({}));
          if (r.ok) {
            setState("done");
            setMsg(j.duplicateOf ? "déjà dans la bibliothèque" : "importé, analyse en cours");
            router.refresh();
          } else {
            setState("error");
            setMsg(j.error ?? "échec");
          }
        }}
        className={`inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface hover:border-accent text-ink-2 hover:text-ink disabled:opacity-70 ${small ? "h-7 px-2 text-[12px]" : "h-9 px-3 text-[13px]"}`}
      >
        {state === "done" ? <Check size={13} className="text-up" /> : <FileDown size={13} />}
        {state === "busy" ? "Import…" : label}
      </button>
      {msg && <span className={`text-[11.5px] ${state === "error" ? "text-down" : "text-ink-3"}`}>{msg}</span>}
    </span>
  );
}
