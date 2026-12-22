import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/api-helpers";

// DEBUG-ENDPOINT (experimentele Python-listener): bewaart alleen het laatste
// record in memory — GEEN database-write, dus geen productiepad.
// Phase 5 gehard (CODE-REVIEW #11): sessie-auth in de handler (niet alleen de
// proxy) + payload-begrenzing zodat het geheugen niet onbeperkt groeit.
const MAX_PAYLOAD_BYTES = 64 * 1024;
let latestRecord: unknown = null;

export const dynamic = "force-dynamic";

export async function GET() {
  const { res } = await requireAuth();
  if (res) return res;
  return NextResponse.json({ record: latestRecord });
}

export async function POST(request: NextRequest) {
  const { res } = await requireAuth();
  if (res) return res;

  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > MAX_PAYLOAD_BYTES) {
    return NextResponse.json(
      { accepted: false, error: "Payload te groot" },
      { status: 413 }
    );
  }

  try {
    latestRecord = await request.json();
  } catch {
    return NextResponse.json(
      { accepted: false, error: "Invalid JSON payload" },
      { status: 400 }
    );
  }

  return NextResponse.json({ accepted: true });
}
