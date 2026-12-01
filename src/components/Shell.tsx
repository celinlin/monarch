"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import {
  Sunrise, LineChart, Building2, SlidersHorizontal, Sigma, FileText, Scale, Star, NotebookPen, Settings,
  Search, Sparkles, Bell, Moon, Sun, Menu, X,
} from "lucide-react";
import { CommandPalette } from "./CommandPalette";
import { Assistant } from "./Assistant";

export const NAV = [
  { href: "/", label: "Home", fr: "Briefing", icon: Sunrise },
  { href: "/markets", label: "Markets", fr: "Marchés", icon: LineChart },
  { href: "/companies", label: "Companies", fr: "Entreprises", icon: Building2 },
  { href: "/screener", label: "Screener", fr: "Screener", icon: SlidersHorizontal, phase: 2 },
  { href: "/lab", label: "Numbers Lab", fr: "Numbers Lab", icon: Sigma, phase: 2 },
  { href: "/documents", label: "Documents", fr: "Documents", icon: FileText },
  { href: "/valuation", label: "Valuation", fr: "Valorisation", icon: Scale, phase: 3 },
  { href: "/watchlist", label: "Watchlist", fr: "Watchlist", icon: Star },
  { href: "/research", label: "Research", fr: "Journal", icon: NotebookPen },
  { href: "/settings", label: "Settings", fr: "Réglages", icon: Settings },
] as const;

export type AssistantScope = { ticker?: string; companyName?: string; documentIds?: number[]; label?: string };
type Ctx = {
  demo: boolean;
  openPalette: () => void;
  askAssistant: (q?: string, scope?: AssistantScope) => void;
  setScope: (s: AssistantScope | null) => void;
};
const ShellCtx = createContext<Ctx | null>(null);
export const useShell = () => useContext(ShellCtx)!;

/** Pages declare their analytical context so the assistant opens scoped to it. */
export function AssistantScopeSetter({ scope }: { scope: AssistantScope }) {
  const { setScope } = useShell();
  const key = JSON.stringify(scope);
  useEffect(() => {
    setScope(JSON.parse(key));
    return () => setScope(null);
  }, [key, setScope]);
  return null;
}

export function Shell({ user, unread, demo = false, children }: { user: { name: string }; unread: number; demo?: boolean; children: React.ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const [palette, setPalette] = useState(false);
  const [assistant, setAssistant] = useState<{ open: boolean; q?: string; nonce: number }>({ open: false, nonce: 0 });
  const [scope, setScope] = useState<AssistantScope | null>(null);
  const [overrideScope, setOverrideScope] = useState<AssistantScope | null>(null);
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [drawer, setDrawer] = useState(false);

  useEffect(() => {
    setTheme((document.documentElement.dataset.theme as "light" | "dark") ?? "light");
  }, []);
  useEffect(() => {
    setDrawer(false);
  }, [path]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if ((e.metaKey || e.ctrlKey) && k === "k") {
        e.preventDefault();
        setPalette((p) => !p);
      } else if ((e.metaKey || e.ctrlKey) && k === "j") {
        e.preventDefault();
        setAssistant((a) => ({ ...a, open: !a.open }));
      } else if (k === "/" && !(e.target as HTMLElement).closest("input,textarea,[contenteditable]")) {
        e.preventDefault();
        setPalette(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const toggleTheme = () => {
    const t = theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = t;
    try {
      localStorage.setItem("monarch-theme", t);
    } catch {}
    setTheme(t);
  };

  const askAssistant = useCallback((q?: string, s?: AssistantScope) => {
    setOverrideScope(s ?? null);
    setAssistant((a) => ({ open: true, q, nonce: a.nonce + 1 }));
  }, []);
  const ctx = useMemo<Ctx>(() => ({ demo, openPalette: () => setPalette(true), askAssistant, setScope }), [askAssistant, demo]);
  const active = (href: string) => (href === "/" ? path === "/" : path.startsWith(href));

  const navList = (
    <nav className="flex flex-col gap-0.5" aria-label="Navigation principale">
      {NAV.map((n) => {
        const Icon = n.icon;
        const on = active(n.href);
        return (
          <Link
            key={n.href}
            href={n.href}
            aria-current={on ? "page" : undefined}
            className={`group flex items-center gap-3 h-9 px-2.5 rounded-lg text-[14px] transition-colors ${on ? "bg-surface-2 text-ink font-medium" : "text-ink-2 hover:text-ink hover:bg-surface-2/60"}`}
          >
            <Icon size={17} strokeWidth={on ? 2 : 1.7} className={on ? "text-accent" : ""} />
            <span className="flex-1">{n.fr}</span>
            {"phase" in n && <span className="text-[10px] text-ink-3 border border-line rounded px-1 leading-4">P{n.phase}</span>}
          </Link>
        );
      })}
    </nav>
  );

  return (
    <ShellCtx.Provider value={ctx}>
      <div className="min-h-dvh lg:grid lg:grid-cols-[232px_1fr]">
        {/* Desktop sidebar */}
        <aside className="hidden lg:flex flex-col gap-6 sticky top-0 h-dvh border-r border-line px-3 py-5 bg-bg">
          <Link href="/" className="flex items-center gap-2 px-2.5">
            <svg width="22" height="22" viewBox="0 0 32 32" aria-hidden><path d="M8 23V10l8 7 8-7v13" fill="none" stroke="var(--accent)" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
            <span className="tracking-[0.22em] text-[12.5px] font-semibold">MONARCH</span>
          </Link>
          <button onClick={() => setPalette(true)} className="mx-1 flex items-center gap-2 h-9 px-2.5 rounded-lg border border-line bg-surface text-ink-3 text-[13.5px] hover:border-line-strong transition-colors">
            <Search size={15} />
            <span className="flex-1 text-left">Rechercher…</span>
            <kbd className="text-[11px] font-mono border border-line rounded px-1">⌘K</kbd>
          </button>
          {navList}
          <div className="mt-auto px-2.5 flex items-center justify-between text-[13px] text-ink-3">
            <span className="truncate">{demo ? "Démo publique" : user.name}</span>
            <button onClick={toggleTheme} aria-label="Changer de thème" className="p-1.5 rounded-md hover:bg-surface-2 hover:text-ink">
              {theme === "dark" ? <Sun size={15} /> : <Moon size={15} />}
            </button>
          </div>
        </aside>

        <div className="min-w-0 flex flex-col">
          {/* Top bar */}
          <header className="sticky top-0 z-30 h-14 flex items-center gap-2 px-4 lg:px-8 border-b border-line bg-bg/85 backdrop-blur-md">
            <button className="lg:hidden p-2 -ml-2" onClick={() => setDrawer(true)} aria-label="Menu">
              <Menu size={20} />
            </button>
            <Link href="/" className="lg:hidden tracking-[0.2em] text-[12px] font-semibold">MONARCH</Link>
            <div className="flex-1" />
            <button onClick={() => setPalette(true)} className="lg:hidden p-2" aria-label="Rechercher">
              <Search size={19} />
            </button>
            <Link href="/watchlist#alertes" className="relative p-2 rounded-lg hover:bg-surface-2" aria-label={`Alertes${unread ? ` (${unread} non lues)` : ""}`}>
              <Bell size={18} />
              {unread > 0 && <span className="absolute top-1 right-1 min-w-4 h-4 px-1 rounded-full bg-accent text-accent-ink text-[10px] font-semibold flex items-center justify-center">{unread}</span>}
            </Link>
            <button onClick={() => askAssistant()} className="flex items-center gap-2 h-9 px-3 rounded-lg bg-ink text-bg text-[13.5px] font-medium hover:opacity-90">
              <Sparkles size={15} />
              <span className="hidden sm:inline">Analyser</span>
              <kbd className="hidden md:inline text-[10.5px] font-mono opacity-60">⌘J</kbd>
            </button>
          </header>
          {demo && (
            <div className="px-4 lg:px-8 py-2 text-[12px] bg-accent-soft text-accent border-b border-line">
              Démo publique en lecture seule — données réelles (SEC, BCE, FRED, cours différés). Documents, watchlist et journal sont réservés à l’instance personnelle. Outil d’analyse, pas un conseil en investissement.
            </div>
          )}
          <main className="flex-1 min-w-0 px-4 lg:px-8 pt-6 pb-28 lg:pb-12">{children}</main>
        </div>
      </div>

      {/* Mobile drawer */}
      {drawer && (
        <div className="lg:hidden fixed inset-0 z-50" role="dialog" aria-modal>
          <div className="absolute inset-0 bg-black/30" onClick={() => setDrawer(false)} />
          <div className="absolute left-0 top-0 bottom-0 w-[78%] max-w-[300px] bg-bg border-r border-line p-4 flex flex-col gap-5 fade-in">
            <div className="flex items-center justify-between">
              <span className="tracking-[0.22em] text-[12.5px] font-semibold">MONARCH</span>
              <button onClick={() => setDrawer(false)} aria-label="Fermer"><X size={20} /></button>
            </div>
            {navList}
            <button onClick={toggleTheme} className="mt-auto flex items-center gap-2 text-[14px] text-ink-2">{theme === "dark" ? <Sun size={16} /> : <Moon size={16} />} Thème</button>
          </div>
        </div>
      )}

      {/* Mobile bottom bar: the five daily destinations */}
      <nav className="lg:hidden fixed bottom-0 inset-x-0 z-40 border-t border-line bg-bg/95 backdrop-blur-md pb-[env(safe-area-inset-bottom)]" aria-label="Navigation rapide">
        <div className="grid grid-cols-5">
          {[NAV[0], NAV[1], NAV[2], NAV[5], NAV[7]].map((n) => {
            const Icon = n.icon;
            const on = active(n.href);
            return (
              <Link key={n.href} href={n.href} className={`flex flex-col items-center gap-0.5 py-2 text-[10.5px] ${on ? "text-accent" : "text-ink-3"}`}>
                <Icon size={19} strokeWidth={on ? 2.1 : 1.7} />
                {n.fr}
              </Link>
            );
          })}
        </div>
      </nav>

      <CommandPalette open={palette} onClose={() => setPalette(false)} onAsk={(q) => { setPalette(false); askAssistant(q); }} navigate={(href) => { setPalette(false); router.push(href); }} />
      <Assistant open={assistant.open} initialQuestion={assistant.q} nonce={assistant.nonce} scope={overrideScope ?? scope} onClose={() => setAssistant((a) => ({ ...a, open: false }))} />
    </ShellCtx.Provider>
  );
}
