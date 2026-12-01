import "server-only";

export class ProviderError extends Error {
  constructor(
    public provider: string,
    message: string,
    public status?: number,
    public retryable = false,
  ) {
    super(`[${provider}] ${message}`);
  }
}

/** Serialises requests per host to respect provider rate limits (SEC: 10 req/s max). */
const lastCall = new Map<string, number>();
const MIN_INTERVAL: Record<string, number> = {
  "data.sec.gov": 150,
  "www.sec.gov": 150,
  "query1.finance.yahoo.com": 120,
};

async function pace(host: string) {
  const gap = MIN_INTERVAL[host] ?? 0;
  if (!gap) return;
  const last = lastCall.get(host) ?? 0;
  const wait = last + gap - Date.now();
  lastCall.set(host, Math.max(Date.now(), last + gap));
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
}

export async function httpGet(
  provider: string,
  url: string,
  opts: { headers?: Record<string, string>; timeoutMs?: number; retries?: number } = {},
): Promise<Response> {
  const host = new URL(url).host;
  const retries = opts.retries ?? 2;
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    await pace(host);
    try {
      const res = await fetch(url, {
        headers: opts.headers,
        signal: AbortSignal.timeout(opts.timeoutMs ?? 20000),
        cache: "no-store",
      });
      if (res.ok) return res;
      const retryable = res.status === 429 || res.status >= 500;
      lastErr = new ProviderError(provider, `HTTP ${res.status} sur ${url}`, res.status, retryable);
      if (!retryable) throw lastErr;
    } catch (e) {
      if (e instanceof ProviderError && !e.retryable) throw e;
      lastErr = e instanceof ProviderError ? e : new ProviderError(provider, `Échec réseau : ${(e as Error).message}`, undefined, true);
    }
    await new Promise((r) => setTimeout(r, 400 * 2 ** attempt));
  }
  throw lastErr;
}

export function secUserAgent() {
  // SEC fair-access policy requires a descriptive User-Agent with a contact.
  return process.env.SEC_USER_AGENT ?? "MONARCH Research Platform admin@monarch-research.local";
}
