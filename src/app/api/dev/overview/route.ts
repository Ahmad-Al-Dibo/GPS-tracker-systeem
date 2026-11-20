// GET /api/dev/overview — server-metrics + service-status voor de
// developer-pagina. Admin-only: bevat host- en procesinformatie.
import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/api-helpers";
import { collectMetrics } from "@/lib/server-metrics";

export async function GET() {
  const admin = await requireAdmin();
  if (admin.res) return admin.res;
  const metrics = await collectMetrics();
  return NextResponse.json({ metrics });
}
