// Meldcentrale (feature 4.6) — tests:
//  A. Settings: webhook-URL/secret opslaan, validatie, secret nooit in GET
//  B. Webhook-flow: regel met kanaal "webhook" → overtreding → delivery →
//     mock-server ontvangt payload met geldige HMAC-signature
//  C. Escalatie: critical event zonder erkenning → webhook (idempotent)
//  D. Email zonder SMTP → delivery faalt netjes met duidelijke fout
//  E. Dedupe: identieke melding binnen 10 min → één verzending
import http from "node:http";
import crypto from "node:crypto";
import { prisma } from "@/lib/db";
import { processIngest } from "@/lib/rules/events";
import { runNotificationDispatch } from "@/lib/jobs/notification-dispatch";
import type { RuleWithConditions } from "@/lib/rules/engine";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const TAG = `mc-${Date.now()}`;
const MOCK_PORT = 5199;
const MOCK_SECRET = "test-secret-123";

function check(cond: boolean, msg: string) {
  if (cond) console.log(`OK: ${msg}`);
  else {
    console.error(`FAIL: ${msg}`);
    process.exitCode = 1;
  }
}

async function freshRules(): Promise<RuleWithConditions[]> {
  return prisma.rule.findMany({
    where: { enabled: true },
    include: { conditions: true, geofence: true },
  }) as unknown as Promise<RuleWithConditions[]>;
}

type Received = { body: string; signature: string | null };

async function main() {
  // ── Lokale webhook-mock ──
  const received: Received[] = [];
  const server = http.createServer((req, res) => {
    let chunks = "";
    req.on("data", (c) => (chunks += c));
    req.on("end", () => {
      received.push({
        body: chunks,
        signature: (req.headers["x-gps-signature"] as string | undefined) ?? null,
      });
      res.statusCode = 200;
      res.end("ok");
    });
  });
  await new Promise<void>((resolve) => server.listen(MOCK_PORT, "127.0.0.1", resolve));

  const login = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identifier: "admin@gps.local", password: "Admin123!" }),
  });
  check(login.status === 200, "login");
  const cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const H = { Cookie: cookie, "Content-Type": "application/json" };

  try {
    // ══ A. Settings ══
    let r = await fetch(`${BASE}/api/settings`, {
      method: "PATCH",
      headers: H,
      body: JSON.stringify({
        webhookUrl: `http://127.0.0.1:${MOCK_PORT}/hook`,
        webhookSecret: MOCK_SECRET,
        escalationMinutes: 15,
      }),
    });
    check(r.status === 200, `settings webhook opslaan (${r.status})`);
    const saved = await r.json();
    check(saved.webhookSecretSet === true, "secret gemarkeerd als ingesteld");
    check(
      saved.webhookSecret === undefined || saved.webhookSecret === null,
      "secret niet teruggegeven in response"
    );

    const g = await (await fetch(`${BASE}/api/settings`, { headers: H })).json();
    check(
      g.webhookSecret === undefined && g.webhookSecretSet === true,
      "GET settings geeft secret niet terug (alleen webhookSecretSet)"
    );

    r = await fetch(`${BASE}/api/settings`, {
      method: "PATCH",
      headers: H,
      body: JSON.stringify({ webhookUrl: "ftp://meldsysteem.example.com" }),
    });
    check(r.status === 400, "webhook-URL niet http(s) → 400");
    r = await fetch(`${BASE}/api/settings`, {
      method: "PATCH",
      headers: H,
      body: JSON.stringify({ escalationMinutes: 9999 }),
    });
    check(r.status === 400, "escalationMinutes te hoog → 400");

    // ══ B. Webhook via regel-kanaal ══
    const vRes = await fetch(`${BASE}/api/vehicles`, {
      method: "POST",
      headers: H,
      body: JSON.stringify({ name: `${TAG}-voertuig`, startingKm: 0 }),
    });
    const vehicle = await vRes.json().catch(() => ({}));
    check(vRes.status === 201 && !!vehicle.id, `voertuig aangemaakt (${vRes.status})`);
    if (!vehicle.id) return;
    const V = vehicle.id as string;

    const ruleRes = await fetch(`${BASE}/api/rules`, {
      method: "POST",
      headers: H,
      body: JSON.stringify({
        name: `${TAG} snelheidsregel`,
        severity: "warning",
        notifyInApp: true,
        notifyChannels: ["in_app", "webhook"],
        conditions: [{ field: "speed_kmh", operator: "gt", value1: 80, value2: null }],
      }),
    });
    const rule = await ruleRes.json().catch(() => ({}));
    check(ruleRes.status === 201 && !!rule.id, `regel met webhook-kanaal (${ruleRes.status})`);

    const ruleList = await (await fetch(`${BASE}/api/rules`, { headers: H })).json();
    const foundRule = (ruleList.rules ?? []).find(
      (x: { id: string }) => x.id === rule.id
    );
    check(
      Array.isArray(foundRule?.notifyChannels) &&
        foundRule.notifyChannels.includes("webhook"),
      `notifyChannels terug in GET (${JSON.stringify(foundRule?.notifyChannels)})`
    );

    // Overtreding triggeren (zoals de ingest-pipeline dat doet)
    await prisma.ingestSource.update({
      where: { id: V },
      data: { speedMps: 33.4, sampledAt: new Date(), receivedAt: new Date(), latitude: 52.25, longitude: 6.92 },
    });
    const src = await prisma.ingestSource.findUnique({ where: { id: V } });
    await processIngest(src!, await freshRules());

    const deliveries1 = await prisma.notificationChannelDelivery.findMany({
      where: { title: { contains: `${TAG} snelheidsregel` } },
    });
    const wh = deliveries1.find((d) => d.channel === "webhook");
    check(!!wh, "webhook-delivery aangemaakt bij overtreding");
    check(
      wh?.status === "sent",
      `delivery direct verzonden naar mock (status: ${wh?.status}, error: ${wh?.lastError ?? "-"})`
    );

    const hook = received.find((m) => m.body.includes(TAG));
    check(!!hook, "mock-server ontving webhook-payload");
    if (hook) {
      const expected = crypto
        .createHmac("sha256", MOCK_SECRET)
        .update(hook.body)
        .digest("hex");
      check(
        hook.signature === `sha256=${expected}`,
        `HMAC-signature klopt (header: ${hook.signature?.slice(0, 24)}…)`
      );
      const payload = JSON.parse(hook.body);
      check(
        payload.severity === "warning" && typeof payload.title === "string",
        "payload bevat severity + title"
      );
    }

    // Dedupe: tweede overtreding binnen 10 min → geen tweede webhook
    const beforeCount = received.length;
    await prisma.event.updateMany({
      where: { vehicleId: V, ruleId: rule.id },
      data: { status: "resolved", resolvedAt: new Date(), endTime: new Date() },
    });
    await prisma.ingestSource.update({
      where: { id: V },
      data: { sampledAt: new Date(), receivedAt: new Date() },
    });
    const src2 = await prisma.ingestSource.findUnique({ where: { id: V } });
    await processIngest(src2!, await freshRules());
    check(
      received.length === beforeCount,
      `dedupe: 2e overtreding binnen 10 min stuurt geen 2e webhook (ontvangen: ${received.length - beforeCount})`
    );

    // ══ C. Escalatie: critical zonder erkenning → webhook ══
    const criticalRuleRes = await fetch(`${BASE}/api/rules`, {
      method: "POST",
      headers: H,
      body: JSON.stringify({
        name: `${TAG} kritieke regel`,
        severity: "critical",
        notifyInApp: true,
        conditions: [{ field: "speed_kmh", operator: "gt", value1: 200, value2: null }],
      }),
    });
    const critRule = await criticalRuleRes.json().catch(() => ({}));
    check(criticalRuleRes.status === 201, `kritieke regel aangemaakt (${criticalRuleRes.status})`);

    // Event "20 minuten geleden, nog niet erkend"
    const ev = await prisma.event.create({
      data: {
        vehicleId: V,
        ruleId: critRule.id,
        ruleVersion: 1,
        severity: "critical",
        status: "new",
        startTime: new Date(Date.now() - 20 * 60_000),
      },
    });

    const beforeEsc = received.length;
    const disp1 = await runNotificationDispatch();
    check(disp1.escalations >= 1, `escalatie gedetectiveerd (${disp1.escalations})`);
    const escDelivery = await prisma.notificationChannelDelivery.findFirst({
      where: { channel: "webhook", eventId: ev.id },
    });
    check(!!escDelivery, "escalatie-delivery met eventId aangemaakt");
    check(
      escDelivery?.status === "sent",
      `escalatie verzonden (status: ${escDelivery?.status}, error: ${escDelivery?.lastError ?? "-"})`
    );
    check(
      received.length > beforeEsc,
      "mock-server ontving escalatie-webhook"
    );
    const escHook = received.slice(beforeEsc).find((m) => m.body.includes("ESCALATIE"));
    if (escHook) {
      const expected = crypto
        .createHmac("sha256", MOCK_SECRET)
        .update(escHook.body)
        .digest("hex");
      check(escHook.signature === `sha256=${expected}`, "escalatie-signature klopt");
    } else {
      check(false, "escalatie-payload bevat ESCALATIE-titel");
    }

    // Idempotent: opnieuw → geen tweede escalatie
    const disp2 = await runNotificationDispatch();
    const escCount = await prisma.notificationChannelDelivery.count({
      where: { channel: "webhook", eventId: ev.id },
    });
    check(
      disp2.escalations === 0 && escCount === 1,
      `2e draai escaleert niet opnieuw (aantal: ${escCount})`
    );

    // Erkennen (status change) stopt verdere escalatie — event is al afgehandeld
    await prisma.event.update({ where: { id: ev.id }, data: { status: "resolved" } });

    // ══ D. Email zonder SMTP → nette fout ══
    const admin = await prisma.user.findUnique({
      where: { email: "admin@gps.local" },
      select: { id: true },
    });
    const emailBefore = await prisma.notificationChannelDelivery.count({
      where: { channel: "email" },
    });
    const { dispatchNotification } = await import("@/lib/notify/dispatch");
    await dispatchNotification({
      title: `${TAG} e-mailtest`,
      body: "Test zonder SMTP-configuratie",
      severity: "warning",
      userIds: admin ? [admin.id] : [],
      channels: ["email"],
      dedupeKey: `mc-email:${TAG}`,
    });
    const emailDelivery = await prisma.notificationChannelDelivery.findFirst({
      where: { channel: "email", title: { contains: `${TAG} e-mailtest` } },
    });
    check(!!emailDelivery, "email-delivery aangemaakt ondanks ontbrekende SMTP");
    check(
      emailDelivery?.status === "pending" || emailDelivery?.status === "failed",
      `email niet verzonden zonder SMTP (status: ${emailDelivery?.status})`
    );
    check(
      (emailDelivery?.lastError ?? "").includes("SMTP"),
      `lastError noemt SMTP (nu: ${emailDelivery?.lastError})`
    );
    const emailAfter = await prisma.notificationChannelDelivery.count({
      where: { channel: "email" },
    });
    check(emailAfter === emailBefore + 1, "precies één email-delivery toegevoegd");

    // ══ Opruimen ══
    await prisma.notificationChannelDelivery.deleteMany({
      where: { title: { contains: TAG } },
    });
    await prisma.notification.deleteMany({ where: { title: { contains: TAG } } });
    await prisma.event.deleteMany({ where: { vehicleId: V } });
    await prisma.rule.deleteMany({ where: { name: { contains: TAG } } });
    await fetch(`${BASE}/api/vehicles/${V}?permanent=true`, {
      method: "DELETE",
      headers: H,
    }).catch(() => undefined);
    await prisma.ingestSource.delete({ where: { id: V } }).catch(() => undefined);
    // Settings terug
    await fetch(`${BASE}/api/settings`, {
      method: "PATCH",
      headers: H,
      body: JSON.stringify({ webhookUrl: null, webhookSecret: null }),
    }).catch(() => undefined);

    console.log(
      process.exitCode
        ? "\nMELDCENTRALE-TEST: MISLUKT"
        : "\nMELDCENTRALE-TEST: ALLE CHECKS GESLAAGD"
    );
  } finally {
    server.close();
  }
}

main().catch((err) => {
  console.error("FAIL: onverwachte fout", err);
  process.exitCode = 1;
});
