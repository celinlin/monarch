import { NextResponse, type NextRequest } from "next/server";

// Edge gate: only checks cookie presence. Real session validation happens server-side (requireUser / apiUser).
// In public demo mode: no login, and every personal (mutating) API is closed.
const DEMO_WRITABLE = ["/api/ai/ask", "/api/sync"];

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (process.env.MONARCH_PUBLIC_DEMO === "1") {
    if (pathname.startsWith("/login") || pathname.startsWith("/setup")) return NextResponse.redirect(new URL("/", req.url));
    if (pathname.startsWith("/api/") && req.method !== "GET" && !DEMO_WRITABLE.includes(pathname))
      return NextResponse.json({ error: "Fonction réservée à l'instance personnelle (démo publique en lecture seule)." }, { status: 403 });
    if (pathname.startsWith("/api/account") || pathname.startsWith("/api/documents")) return NextResponse.json({ error: "Indisponible en démo publique." }, { status: 403 });
    return NextResponse.next();
  }
  if (pathname.startsWith("/login") || pathname.startsWith("/setup") || pathname.startsWith("/api/auth")) return NextResponse.next();
  if (!req.cookies.get("monarch_session")) {
    if (pathname.startsWith("/api/")) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    return NextResponse.redirect(url);
  }
  const res = NextResponse.next();
  res.headers.set("X-Content-Type-Options", "nosniff");
  res.headers.set("Referrer-Policy", "same-origin");
  res.headers.set("X-Frame-Options", "DENY");
  return res;
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg).*)"] };
