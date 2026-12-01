"use client";
import { Sparkles } from "lucide-react";
import { useShell, type AssistantScope } from "./Shell";

export function AskButton({ q, label = "Analyser", scope, variant = "outline" }: { q?: string; label?: string; scope?: AssistantScope; variant?: "outline" | "link" }) {
  const { askAssistant } = useShell();
  if (variant === "link")
    return (
      <button onClick={() => askAssistant(q, scope)} className="inline-flex items-center gap-1 text-[12.5px] text-accent hover:underline underline-offset-2">
        <Sparkles size={12} /> {label}
      </button>
    );
  return (
    <button onClick={() => askAssistant(q, scope)} className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-line bg-surface text-[13px] text-ink-2 hover:text-ink hover:border-line-strong transition-colors">
      <Sparkles size={14} className="text-accent" /> {label}
    </button>
  );
}
