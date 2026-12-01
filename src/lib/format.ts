// Shared, locale-aware formatting (fr-FR). Pure — usable on server and client.
export type Kind = "currency" | "pct" | "x" | "per_share" | "shares" | "days" | "number";

const nf = (min: number, max: number) => new Intl.NumberFormat("fr-FR", { minimumFractionDigits: min, maximumFractionDigits: max });

export function compact(v: number, currency?: string | null) {
  const a = Math.abs(v);
  const sign = v < 0 ? "−" : "";
  const sym = currency === "USD" ? "$" : currency === "EUR" ? "€" : currency ? ` ${currency}` : "";
  const pre = currency === "USD" ? sym : "";
  const post = currency && currency !== "USD" ? (currency === "EUR" ? " €" : sym) : "";
  if (a >= 1e12) return `${sign}${pre}${nf(0, 2).format(a / 1e12)} T${post}`;
  if (a >= 1e9) return `${sign}${pre}${nf(0, 1).format(a / 1e9)} Md${post}`;
  if (a >= 1e6) return `${sign}${pre}${nf(0, 1).format(a / 1e6)} M${post}`;
  if (a >= 1e3) return `${sign}${pre}${nf(0, 1).format(a / 1e3)} k${post}`;
  return `${sign}${pre}${nf(0, 2).format(a)}${post}`;
}

export function fmt(v: number | null | undefined, kind: Kind, currency?: string | null): string {
  if (v == null || !Number.isFinite(v)) return "—";
  switch (kind) {
    case "currency":
      return compact(v, currency);
    case "pct":
      return `${v < 0 ? "−" : ""}${nf(1, 1).format(Math.abs(v * 100))} %`;
    case "x":
      return `${v < 0 ? "−" : ""}${nf(1, 1).format(Math.abs(v))}×`;
    case "per_share":
      return `${v < 0 ? "−" : ""}${nf(2, 2).format(Math.abs(v))}${currency === "EUR" ? " €" : currency === "USD" ? " $" : currency ? ` ${currency}` : ""}`;
    case "shares":
      return compact(v).replace(/\s*$/, "");
    case "days":
      return `${nf(0, 0).format(v)} j`;
    default:
      return nf(0, 2).format(v);
  }
}

export const signed = (v: number | null | undefined, digits = 2) =>
  v == null ? "—" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${nf(digits, digits).format(Math.abs(v))}`;
export const signedPct = (v: number | null | undefined, digits = 2) =>
  v == null ? "—" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${nf(digits, digits).format(Math.abs(v * 100))} %`;
export const price = (v: number | null | undefined, digits = 2) => (v == null ? "—" : nf(digits, digits).format(v));

export function dateFr(iso: string | null | undefined, withTime = false) {
  if (!iso) return "—";
  const d = new Date(iso.length === 10 ? iso + "T12:00:00Z" : iso);
  return new Intl.DateTimeFormat("fr-FR", withTime ? { timeZone: "Europe/Paris", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" } : { timeZone: "Europe/Paris", day: "numeric", month: "short", year: "numeric" }).format(d);
}

export function ago(iso: string | null | undefined) {
  if (!iso) return "jamais";
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return "à l'instant";
  if (s < 3600) return `il y a ${Math.round(s / 60)} min`;
  if (s < 86400) return `il y a ${Math.round(s / 3600)} h`;
  return `il y a ${Math.round(s / 86400)} j`;
}

export function toCsv(rows: (string | number | null | undefined)[][]) {
  return rows
    .map((r) =>
      r
        .map((c) => {
          const s = c == null ? "" : String(c);
          return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
        })
        .join(";"),
    )
    .join("\n");
}
