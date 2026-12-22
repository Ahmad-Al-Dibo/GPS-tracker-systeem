// Chauffier-scorecard (feature 4.5).
// GET /api/persons/[id]/scorecard?from=&to= — cijfers + eindscore + fleet-rank
import { NextRequest, NextResponse } from "next/server";
import { requireAuth, requireUuid } from "@/lib/api-helpers";
import { driverScorecard } from "@/lib/drivers";

type Params = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  const { res } = await requireAuth();
  if (res) return res;

  const { id } = await params;
  const badId = requireUuid(id);
  if (badId) return badId;

  const url = new URL(req.url);
  const from = url.searchParams.get("from") ?? undefined;
  const to = url.searchParams.get("to") ?? undefined;

  const card = await driverScorecard(id, { from, to });
  if (!card) {
    return NextResponse.json({ error: "Niet gevonden" }, { status: 404 });
  }
  return NextResponse.json(card);
}
