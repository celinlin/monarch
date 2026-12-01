"use client";
import { useEffect, useState } from "react";
import type { Quote, MacroLatest } from "@/lib/server/providers/market";
import { Sparkline, PriceChart, SeriesChart } from "../charts";
import { SourceTag } from "../ui";
import { AskButton } from "../AskButton";
import { price, signedPct, dateFr } from "@/lib/format";

const CATS: { id: string; label: string }[] = [
  { id: "index", label: "Indices" },
  { id: "sector", label: "Secteurs US (ETF)" },
  { id: "commodity", label: "Matières premières" },
  { id: "crypto", label: "Cryptoactifs" },
  { id: "volatility", label: "Volatilité" },
];

function zScore(q: Quote) {
  if (!q.spark || q.change_pct == null) return null;
  const pts = JSON.parse(q.spark) as [number, number][];
  const r: number[] = [];
  for (let i = 1; i < pts.length - 1; i++) r.push(pts[i][1] / pts[i - 1][1] - 1);
  if (r.length < 5) return null;
  const m = r.reduce((a, b) => a + b, 0) / r.length;
  const sd = Math.sqrt(r.reduce((a, b) => a + (b - m) ** 2, 0) / (r.length - 1));
  return sd ? q.change_pct / sd : null;
}

export function MarketsView({ quotes, macro, initial }: { quotes: Quote[]; macro: MacroLatest[]; initial: string }) {
  const [sel, setSel] = useState(initial);
  const [range, setRange] = useState("1y");
  const [hist, setHist] = useState<{ spark: [number, number][]; currency: string | null; asOf: string | null; name: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [macroSel, setMacroSel] = useState("US10Y");
  useEffect(() => {
    setHist(null);
    setErr(null);
    fetch(`/api/quote?symbol=${encodeURIComponent(sel)}&range=${range}`).then((r) => r.json()).then((j) => (j.error ? setErr(j.error) : setHist(j))).catch((e) => setErr(String(e)));
  }, [sel, range]);
  const selQ = quotes.find((q) => q.symbol === sel);
  const ms = macro.find((m) => m.id === macroSel);
  return (
    <div className="space-y-12">
      <div className="grid lg:grid-cols-[1fr_380px] gap-8">
        <section className="min-w-0">
          <div className="flex items-end justify-between gap-3 mb-2">
            <div>
              <div className="text-[13px] text-ink-3">{selQ?.name ?? sel}</div>
              <div className="display text-[34px] num leading-tight">{price(selQ?.value)} <span className="text-[15px] text-ink-3">{selQ?.currency}</span></div>
              <div className={`num text-[14px] ${selQ?.change_pct == null ? "text-ink-3" : selQ.change_pct >= 0 ? "text-up" : "text-down"}`}>{signedPct(selQ?.change_pct)} vs clôture précédente</div>
            </div>
            <div className="flex flex-col items-end gap-2">
              <div className="inline-flex rounded-lg border border-line p-0.5 bg-surface">{["1mo", "6mo", "1y", "5y", "max"].map((r) => <button key={r} onClick={() => setRange(r)} className={`h-7 px-2 rounded-md text-[12px] ${range === r ? "bg-ink text-bg" : "text-ink-2"}`}>{{ "1mo": "1M", "6mo": "6M", "1y": "1A", "5y": "5A", max: "Max" }[r]}</button>)}</div>
              <AskButton variant="link" label="Pourquoi ce mouvement ?" q={`Pourquoi ${selQ?.name ?? sel} a-t-il évolué ainsi récemment ? Distingue les faits observés des effets possibles.`} />
            </div>
          </div>
          {hist ? <PriceChart points={hist.spark} height={300} currency={hist.currency} /> : err ? <p className="text-down text-[13px] h-[300px]">{err}</p> : <div className="skeleton h-[300px]" />}
          <SourceTag provider="Yahoo Finance (non officiel)" asOf={selQ?.as_of} retrievedAt={selQ?.retrieved_at} latency={selQ?.latency_note ?? "différé"} href={selQ?.source_url} />
        </section>
        <aside className="space-y-6">
          {CATS.map((c) => {
            const qs = quotes.filter((q) => q.category === c.id);
            if (!qs.length) return null;
            return (
              <div key={c.id}>
                <div className="eyebrow mb-1">{c.label}</div>
                {qs.map((q) => {
                  const z = c.id === "sector" ? zScore(q) : null;
                  const spark = q.spark ? (JSON.parse(q.spark) as [number, number][]).slice(-30).map((p) => p[1]) : [];
                  return (
                    <button key={q.symbol} onClick={() => setSel(q.symbol)} className={`w-full flex items-center gap-3 py-1.5 px-2 -mx-2 rounded-md text-left ${sel === q.symbol ? "bg-surface-2" : "hover:bg-surface-2/60"}`}>
                      <span className="flex-1 truncate text-[13px]">{q.name}{z != null && Math.abs(z) >= 2 && <span className="ml-1 text-[10.5px] text-warn">{z.toFixed(1)}σ</span>}</span>
                      <Sparkline points={spark} width={52} height={18} tone={q.change_pct == null ? "neutral" : q.change_pct >= 0 ? "up" : "down"} />
                      <span className="num text-[13px] w-20 text-right">{price(q.value, q.value != null && q.value < 10 ? 3 : 2)}</span>
                      <span className={`num text-[12px] w-16 text-right ${q.change_pct == null ? "text-ink-3" : q.change_pct >= 0 ? "text-up" : "text-down"}`}>{signedPct(q.change_pct)}</span>
                    </button>
                  );
                })}
              </div>
            );
          })}
        </aside>
      </div>

      <section>
        <h2 className="display text-[26px] mb-4">Taux, inflation & devises</h2>
        <div className="grid lg:grid-cols-[380px_1fr] gap-8">
          <div className="border border-line rounded-xl bg-surface divide-y divide-line">
            {macro.map((m) => {
              const stale = m.date && (Date.now() - Date.parse(m.date)) / 86400e3 > (m.frequency.startsWith("Mensuelle") ? 105 : 10);
              return (
                <button key={m.id} onClick={() => setMacroSel(m.id)} className={`w-full flex items-center justify-between px-3 py-2 text-left ${macroSel === m.id ? "bg-surface-2" : "hover:bg-surface-2/50"}`}>
                  <div className="min-w-0"><div className="text-[13px] truncate">{m.title}</div><div className="text-[11px] text-ink-3">{m.provider === "fred" ? "FRED" : m.provider === "ecb" ? "BCE" : m.provider.split(" (")[0]} · {m.date ? dateFr(m.date) : "—"}{stale ? <span className="text-warn"> · non actualisée par la source</span> : ""}</div></div>
                  <div className="num text-[13.5px]">{m.value != null ? `${price(m.value, m.category === "fx" ? 4 : 2)}${m.units === "%" ? " %" : ""}` : "—"}</div>
                </button>
              );
            })}
          </div>
          {ms && (
            <div className="min-w-0">
              <div className="text-[14px] font-medium">{ms.title}</div>
              <div className="text-[12px] text-ink-3 mb-2">{ms.units} · {ms.frequency}{ms.transform === "yoy" ? " · glissement annuel calculé par MONARCH à partir de l’indice publié" : ""}</div>
              <SeriesChart labels={ms.history.map((h) => h[0])} kind="number" height={300} series={[{ key: "v", name: ms.title, type: "line", values: ms.history.map((h) => h[1]) }]} />
              <SourceTag provider={ms.provider === "fred" ? "FRED, Federal Reserve Bank of St. Louis" : ms.provider === "ecb" ? "Banque centrale européenne" : ms.provider} asOf={ms.date} retrievedAt={ms.retrievedAt} href={ms.sourceUrl} />
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
