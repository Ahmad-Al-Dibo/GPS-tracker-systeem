// GET /api/dev/logs — serverlogs voor de developer-pagina. Admin-only.
//
//   ?source=journal  terminal-logs (journalctl; alleen Linux-server)
//   ?source=errors   API-fouten: nginx access-log (status >= 400) + in-app ring
//   &unit=all|gps-web|gps-tcp|gps-jobs   &lines=1..1000 (standaard 200)
import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/api-helpers";
import { readJournal, readNginxApiErrors, type Unit } from "@/lib/server-logs";
import { recentAppErrors } from "@/lib/error-log";

export async function GET(req: NextRequest) {
  const admin = await requireAdmin();
  if (admin.res) return admin.res;

  const url = new URL(req.url);
  const source = url.searchParams.get("source") ?? "journal";
  const unit = (url.searchParams.get("unit") ?? "all") as Unit;
  const lines = Number(url.searchParams.get("lines") ?? 200);

  if (source === "journal") {
    const journal = await readJournal(unit, lines);
    return NextResponse.json({ source, ...journal });
  }

  if (source === "errors") {
    const [nginx, appErrors] = await Promise.all([
      readNginxApiErrors(lines),
      Promise.resolve(recentAppErrors(lines)),
    ]);
    return NextResponse.json({
      source,
      nginx,
      app: { available: true, errors: appErrors },
    });
  }

  return NextResponse.json({ error: "onbekende source" }, { status: 400 });
}
