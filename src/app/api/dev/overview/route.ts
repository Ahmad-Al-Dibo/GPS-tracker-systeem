// GET /api/dev/overview — server-metrics + service-status + request-ring
// voor de developer-pagina. Admin-only: bevat host- en procesinformatie.
import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/api-helpers";
import { collectMetrics } from "@/lib/server-metrics";
import { getRequestLog, getRequestStats } from "@/lib/logger";

export async function GET() {
  const admin = await requireAdmin();
  if (admin.res) return admin.res;
  const metrics = await collectMetrics();
  return NextResponse.json({
    metrics,
    requests: {
      recent: getRequestLog(80),
      stats: getRequestStats(30),
    },
  });
}
