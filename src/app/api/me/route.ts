// GET /api/me — huidige gebruiker
import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/api-helpers";

export async function GET() {
  // D18: gedeelde guard i.p.v. losse getAuth()+401 (zelfde bericht/status).
  const { auth, res } = await requireAuth();
  if (res) return res;
  return NextResponse.json(auth!.user);
}
