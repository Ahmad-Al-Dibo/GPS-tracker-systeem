// Uitgaande commando naar een GPS-tracker (feature 4.11, GAP-1).
// POST /api/trackers/[id]/command — { command, params? }
//   command: get_status | get_gps | get_io | reboot | dout_on | dout_off | dout_pulse
// Stuurt het commando via het loopback-kanaal naar de Teltonika-listener
// (GPS_HTTP_PORT, default 127.0.0.1:8787), dat het als Codec12-frame naar de
// actieve socket van het apparaat schrijft. Alleen verified apparaten met een
// actieve verbinding; volledig geaudiet.
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import {
  requireTrackerAccess,
  jsonError,
  deviceVerificationStatus,
} from "@/lib/api-helpers";
import { logAudit } from "@/lib/audit";

type Params = { params: Promise<{ id: string }> };

const COMMANDS = [
  "get_status",
  "get_gps",
  "get_io",
  "reboot",
  "dout_on",
  "dout_off",
  "dout_pulse",
] as const;

const commandSchema = z.object({
  command: z.enum(COMMANDS),
  params: z
    .object({
      durationMs: z.number().int().min(50).max(10_000).optional(),
    })
    .optional(),
});

function listenerBase(): string {
  const host = process.env.GPS_HTTP_HOST ?? "127.0.0.1";
  const port = process.env.GPS_HTTP_PORT ?? process.env.HTTP_PORT ?? "8787";
  return `http://${host}:${port}`;
}

export async function POST(req: NextRequest, { params }: Params) {
  const { id } = await params;
  const access = await requireTrackerAccess(id);
  if (access.res) return access.res;
  const { auth, source, device } = access;

  // IMEI bepalen: hardware-device direct, anders het gekoppelde apparaat van
  // het voertuig. Alleen verified apparaten accepteren commando's (status is
  // afgeleid: gekoppeld = verified, revoced via device.status).
  let imei: string | null = null;
  if (device) {
    if (deviceVerificationStatus(device) !== "verified") {
      return jsonError("Alleen geverifieerde apparaten accepteren commando's", 403);
    }
    imei = device.imei;
  } else if (source) {
    const linked = await prisma.gpsDevice.findFirst({
      where: { vehicleId: source.id, imei: { not: null } },
    });
    if (linked && deviceVerificationStatus(linked) !== "verified") {
      return jsonError("Alleen geverifieerde apparaten accepteren commando's", 403);
    }
    imei = linked?.imei ?? null;
  }

  if (!imei) {
    return jsonError("Dit tracker-id heeft geen hardware-apparaat met IMEI", 400);
  }
  return sendCommand(req, imei, auth.user.id, id);
}

async function sendCommand(
  req: NextRequest,
  imei: string,
  userId: string,
  trackerId: string
) {
  const body = await req.json().catch(() => null);
  const parsed = commandSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Ongeldige invoer", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  // Loopback naar de listener (alleen 127.0.0.1/::1 — geen externe URLs).
  let result: { status: number; body: Record<string, unknown> };
  try {
    const res = await fetch(`${listenerBase()}/command`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        imei,
        command: parsed.data.command,
        params: parsed.data.params ?? {},
      }),
      signal: AbortSignal.timeout(5000),
    });
    result = { status: res.status, body: await res.json().catch(() => ({})) };
  } catch {
    return jsonError("GPS-listener niet bereikbaar", 503);
  }

  if (result.status !== 200) {
    const message =
      result.body.error === "not_connected"
        ? "Apparaat heeft geen actieve verbinding"
        : String(result.body.error ?? "Commando kon niet gestuurd worden");
    return NextResponse.json({ error: message }, { status: result.status });
  }

  await logAudit(userId, "tracker.command", "tracker", trackerId, {
    imei,
    command: parsed.data.command,
    commandId: String(result.body.id ?? ""),
  });

  return NextResponse.json({
    ok: true,
    commandId: result.body.id,
    status: result.body.status,
    imei,
    command: parsed.data.command,
  });
}
