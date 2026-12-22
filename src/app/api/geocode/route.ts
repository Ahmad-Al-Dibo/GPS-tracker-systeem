// GET /api/geocode?q=… — server-side geocoding (Photon + Nominatim fallback)
import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/api-helpers";
import { geocode } from "@/lib/geocode";
import { createRateLimiter } from "@/lib/rate-limit";

// Per-gebruikerslimiet: de geocode-providers zijn externe diensten met
// kosten/rate-limits — onbeperkt doorzoeken vanaf één sessie is misbruikbaar
// (CODE-REVIEW #4).
const geocodeLimiter = createRateLimiter(15 * 60_000);
const MAX_GEOCODE_PER_WINDOW = 60;

export async function GET(req: NextRequest) {
  const { auth, res } = await requireAuth();
  if (res) return res;

  const limiterKey = `geocode:${auth!.user.id}`;
  if (geocodeLimiter.isLimited(limiterKey, MAX_GEOCODE_PER_WINDOW)) {
    return NextResponse.json(
      { error: "Te veel zoekopdrachten; probeer het over enkele minuten opnieuw" },
      { status: 429 }
    );
  }
  geocodeLimiter.record(limiterKey);

  const q = new URL(req.url).searchParams.get("q") ?? "";
  if (q.trim().length < 3) {
    return NextResponse.json({ error: "Query moet minimaal 3 tekens zijn" }, { status: 400 });
  }
  if (q.length > 200) {
    return NextResponse.json({ error: "Query te lang" }, { status: 400 });
  }

  try {
    const { results, provider } = await geocode(q);
    return NextResponse.json({ results, provider });
  } catch (err) {
    // Upstream-tekst (Photon/Nominatim) niet teruggeven aan de client;
    // volledige fout wel server-side zodat debugging mogelijk blijft.
    console.error("[geocode] provider failure:", err);
    return NextResponse.json(
      { error: "Geocoding mislukt — externe dienst tijdelijk niet beschikbaar" },
      { status: 502 }
    );
  }
}
