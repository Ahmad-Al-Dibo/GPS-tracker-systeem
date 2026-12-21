// RDW-kentekenlookup (feature 4.13).
// GET /api/vehicles/rdw?kenteken=G-137-KN — haalt merk, type, brandstof en
// APK-datum op bij de publieke RDW Open Data-API. Retourneert een VOORSTEL;
// de client vult de velden in maar slaat niets automatisch op (handmatig
// ingevulde waarden blijven leidend — de gebruiker kiest wat hij overneemt).
import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/api-helpers";
import { lookupKenteken, normalizeKenteken, isValidKenteken } from "@/lib/rdw";

export async function GET(req: NextRequest) {
  const { res } = await requireAuth();
  if (res) return res;

  const raw = req.nextUrl.searchParams.get("kenteken") ?? "";
  const kenteken = normalizeKenteken(raw);
  if (!isValidKenteken(kenteken)) {
    return NextResponse.json(
      { error: "Ongeldig kenteken (verwacht bijv. G-137-KN of AB123C)" },
      { status: 400 }
    );
  }

  try {
    const result = await lookupKenteken(raw);
    if (!result) {
      return NextResponse.json(
        { error: "Kenteken niet gevonden bij de RDW", kenteken },
        { status: 404 }
      );
    }
    return NextResponse.json(result);
  } catch (err) {
    console.error("RDW lookup failed:", err);
    return NextResponse.json(
      { error: "RDW-oproep mislukt (netwerk of timeout)" },
      { status: 502 }
    );
  }
}
