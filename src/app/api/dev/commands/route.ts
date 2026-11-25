// GET /api/dev/commands — de commando-lijst met uitleg en voorbeeld voor
// de popup op de developer-pagina. Alleen de metadata (geen uitvoering).
import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/api-helpers";
import { commandList } from "@/lib/dev-commands";

export async function GET() {
  const admin = await requireAdmin();
  if (admin.res) return admin.res;
  return NextResponse.json({ commands: commandList() });
}
