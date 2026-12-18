// Rapportplanning CRUD (feature 4.10).
// GET  /api/reports/schedules          — eigen plannen (admin: alle)
// POST /api/reports/schedules          — nieuw plan
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/api-helpers";
import { isReportType, REPORT_TYPES } from "@/lib/reports";
import { z } from "zod";

const scheduleSchema = z
  .object({
    name: z.string().trim().max(80).nullable().optional(),
    type: z.string(),
    weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7),
    time: z.string().regex(/^\d{2}:\d{2}$/, "HH:mm verwacht"),
    recipients: z
      .array(z.string().email("Ongeldig e-mailadres"))
      .max(20)
      .default([]),
    periodDays: z.number().int().min(1).max(365).default(7),
    enabled: z.boolean().default(true),
  })
  .refine((d) => isReportType(d.type), { message: "Onbekend rapporttype" });

function serialize(s: {
  id: string;
  name: string | null;
  type: string;
  weekdays: number[];
  time: string;
  recipients: string[];
  periodDays: number;
  enabled: boolean;
  createdBy: string;
  lastRunAt: Date | null;
  createdAt: Date;
}) {
  return {
    id: s.id,
    name: s.name,
    type: s.type,
    weekdays: s.weekdays,
    time: s.time,
    recipients: s.recipients,
    periodDays: s.periodDays,
    enabled: s.enabled,
    createdBy: s.createdBy,
    lastRunAt: s.lastRunAt?.toISOString() ?? null,
    createdAt: s.createdAt.toISOString(),
  };
}

export async function GET() {
  const { auth, res } = await requireAuth();
  if (res) return res;

  const schedules = await prisma.reportSchedule.findMany({
    where: auth!.user.role === "admin" ? {} : { createdBy: auth!.user.id },
    orderBy: { createdAt: "desc" },
  });

  return NextResponse.json({
    schedules: schedules.map(serialize),
    availableTypes: [...REPORT_TYPES],
  });
}

export async function POST(req: NextRequest) {
  const { auth, res } = await requireAuth();
  if (res) return res;

  const body = await req.json().catch(() => null);
  const parsed = scheduleSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Ongeldige invoer", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const schedule = await prisma.reportSchedule.create({
    data: {
      name: parsed.data.name ?? null,
      type: parsed.data.type,
      weekdays: parsed.data.weekdays,
      time: parsed.data.time,
      recipients: parsed.data.recipients,
      periodDays: parsed.data.periodDays,
      enabled: parsed.data.enabled,
      createdBy: auth!.user.id,
    },
  });

  return NextResponse.json(serialize(schedule), { status: 201 });
}
