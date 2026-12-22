// Route-guard: sessie → app; default-deny voor /api/* met expliciete
// publieke uitzonderingen (zie isPublic hieronder).
// Publieke registratie is verwijderd — alleen admin-account via seed.
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { SESSION_COOKIE, SESSION_TTL_MS, isUuid } from "@/lib/auth-session";

export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const sessionId = req.cookies.get(SESSION_COOKIE)?.value;

  // Default-deny: alles is beschermd behalve deze expliciete lijst.
  // Bewust klein — nieuwe routes zijn daarmee direct afgeschermd
  // (defence-in-depth; handlers blijven hun eigen requireAuth draaien).
  const isPublic =
    pathname === "/" ||
    pathname === "/login" ||
    // Sessieloos: login/logout (eigen validatie)
    pathname.startsWith("/api/auth") ||
    // Machine-tot-machine: eigen key-auth in de handler
    pathname === "/api/ingest" ||
    pathname.startsWith("/api/ingest/teltonika") ||
    // Publieke API v1 (feature 4.9): X-API-Key + scope-check in de handlers
    pathname.startsWith("/api/v1") ||
    // Mobiele app-provisioning: eigen X-API-Key-auth + rate-limit
    pathname === "/api/trackers/enroll" ||
    // Healthchecks moeten onbeantwoord blijven voor load balancers
    pathname.startsWith("/api/health");

  if (isPublic) return NextResponse.next();

  // Niet-UUID cookie (corrupt of handmatig gewijzigd) → behandelen als
  // geen sessie. Zonder deze guard gooide Prisma een validatiefout in de
  // Uuid-kolom → 500 op API-routes in plaats van een nette 401.
  if (!sessionId || !isUuid(sessionId)) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "Niet ingelogd" }, { status: 401 });
    }
    const url = new URL("/login", req.url);
    url.searchParams.set("callbackUrl", pathname);
    return NextResponse.redirect(url);
  }

  let session;
  try {
    session = await prisma.session.findUnique({
      where: { id: sessionId },
      include: { user: true },
    });
  } catch (err) {
    // DB-fout: veiligste optie is toegang weigeren (sessie niet verifiëerbaar)
    console.error(
      "[proxy] Sessie-validatie mislukt:",
      err instanceof Error ? err.message : String(err)
    );
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "Serverfout" }, { status: 500 });
    }
    return NextResponse.redirect(new URL("/login", req.url));
  }

  if (!session || session.revokedAt || session.expiresAt.getTime() <= Date.now()) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "Sessie verlopen" }, { status: 401 });
    }
    return NextResponse.redirect(new URL("/login", req.url));
  }

  // ── Sliding expiration ──
  // Een actieve gebruiker wordt verlengd zodra de helft van de TTL
  // verstreken is (max1 verlenging per3,5 dagen per sessie) — zo logt een
  // dagelijks gebruiker nooit zomaar uit, terwijl een inactieve sessie
  // na7 dagen gewoon vervalt. DB én cookie worden samen verlengd, anders
  // verdwijnt de cookie eerder dan de sessie.
  const remaining = session.expiresAt.getTime() - Date.now();
  if (remaining < SESSION_TTL_MS / 2) {
    const newExpires = new Date(Date.now() + SESSION_TTL_MS);
    // B30-fix: deze update stond niet in try/catch — een DB-fout tijdens
    // verlenging brak de middleware. Nu graceful: verlenging wordt overgeslagen
    // (en bij de volgende aanroep opnieuw geprobeerd); de sessie zelf is nog
    // geldig, dus het verzoek gaat normaal door.
    let extended = false;
    try {
      await prisma.session.update({
        where: { id: session.id },
        data: { expiresAt: newExpires },
      });
      extended = true;
    } catch (err) {
      console.error(
        "[proxy] Sessie-verlenging mislukt:",
        err instanceof Error ? err.message : String(err)
      );
    }
    if (extended) {
      const resp = NextResponse.next();
      resp.cookies.set(SESSION_COOKIE, session.id, {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        path: "/",
        expires: newExpires,
      });
      return resp;
    }
  }

  // /app/users alleen admin
  if (pathname.startsWith("/app/users") && session.user.role !== "admin") {
    return NextResponse.redirect(new URL("/app", req.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/app/:path*", "/dashboard/:path*", "/api/:path*"],
};
