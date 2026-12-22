// Reports API: professioneel export systeem
// - CSV-download (standaard) en JSON-preview (?format=json) voor de UI
// - Rapporttypes: events, activity, availability, distances, tasks
// - Datumfilter van/to op de relevante velden; soft delete gefilterd
// De rapportdefinitie en CSV-conversie leven in src/lib/reports/ (feature
// 4.10) zodat ook de plannings-job dezelfde bouw gebruikt.
import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/api-helpers";
import { buildReport, toCsv, isReportType, REPORT_TYPES } from "@/lib/reports";

export async function GET(req: NextRequest) {
  const { auth, res } = await requireAuth();
  if (res) return res;

  const url = new URL(req.url);
  const type = url.searchParams.get("type") ?? "events";
  const from = url.searchParams.get("from") ?? undefined;
  const to = url.searchParams.get("to") ?? undefined;
  const format = url.searchParams.get("format") ?? "csv";

  if (!isReportType(type)) {
    return NextResponse.json(
      { error: "Onbekend rapporttype", available: [...REPORT_TYPES] },
      { status: 400 }
    );
  }

  let built: { title: string; columns: string[]; rows: Record<string, string | number | null>[] };
  try {
    built = await buildReport(type, {
      from,
      to,
      requester: { id: auth!.user.id, role: auth!.user.role },
    });
  } catch (err) {
    console.error("Report build failed:", err);
    return NextResponse.json({ error: "Rapport genereren mislukt" }, { status: 500 });
  }

  // JSON-preview voor de UI (tabel + statistieken)
  if (format === "json") {
    return NextResponse.json({
      type,
      title: built.title,
      columns: built.columns,
      total: built.rows.length,
      from: from ?? null,
      to: to ?? null,
      generatedAt: new Date().toISOString(),
      rows: built.rows.slice(0, 200),
      truncated: built.rows.length > 200,
    });
  }

  // CSV
  const csv = toCsv(built.columns, built.rows);
  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="rapport-${type}-${new Date().toISOString().slice(0, 10)}.csv"`,
    },
  });
}
