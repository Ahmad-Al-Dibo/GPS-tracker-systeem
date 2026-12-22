// Web Push (feature 4.7) — tests:
//  A. Subscription-API (publieke sleutel, aanmaken, validatie, verwijderen)
//  B. Service worker publiek bereikbaar
//  C. Push-kanaal in de dispatch: echte web-push-verzending naar een
//     lokaal HTTPS-mock-endpoint (VAPID + encryptie; self-signed cert,
//     TLS-verificatie uit voor het mock-endpoint) + 404-afhandeling
import https from "node:https";
import crypto from "node:crypto";
import selfsigned from "selfsigned";
import { prisma } from "@/lib/db";
import { dispatchNotification, attemptDelivery } from "@/lib/notify/dispatch";

// Web-push stuurt altijd HTTPS — de lokale mock draait met een self-signed
// cert; uitzetten voor dit testproces (alleen mock-endpoints in deze test).
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const TAG = `pb-${Date.now()}`;
const MOCK_PORT = 5299;

function check(cond: boolean, msg: string) {
  if (cond) console.log(`OK: ${msg}`);
  else {
    console.error(`FAIL: ${msg}`);
    process.exitCode = 1;
  }
}

/** Geldige P-256 publieke sleutel (raw point) + auth-secret als base64url —
 *  precies wat een browser aan pushManager.subscribe() zou opleveren. */
function browserKeys(): { p256dh: string; auth: string } {
  const { publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const spki = publicKey.export({ type: "spki", format: "der" }) as Buffer;
  const raw = spki.subarray(spki.length - 65); // 0x04 || X || Y
  return {
    p256dh: Buffer.from(raw).toString("base64url"),
    auth: crypto.randomBytes(16).toString("base64url"),
  };
}

async function main() {
  // ── Lokale push-mock (HTTPS): ontvangt web-push-verzoeken ──
  const received: { url: string; bodyBytes: number; status: number }[] = [];
  let mode: "ok" | "gone" = "ok";
  const pems = await selfsigned.generate(
    [{ name: "commonName", value: "localhost" }],
    { keySize: 2048 }
  );
  const server = https.createServer(
    { key: pems.private, cert: pems.cert },
    (req, res) => {
      let bytes = 0;
      req.on("data", (c) => (bytes += c.length));
      req.on("end", () => {
        received.push({ url: req.url ?? "", bodyBytes: bytes, status: 0 });
        if (mode === "gone") {
          res.statusCode = 404;
          res.end();
        } else {
          res.statusCode = 200;
          res.end();
        }
      });
    }
  );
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
    // ── Opruimen restjes eerdere runs (crashte runs sloegen opruiming over) ──
    await prisma.pushSubscription.deleteMany({
      where: { endpoint: { contains: `127.0.0.1:${MOCK_PORT}` } },
    });
    await prisma.notificationChannelDelivery.deleteMany({
      where: { target: { contains: `127.0.0.1:${MOCK_PORT}` } },
    });

    // ══ A. API ══
    const keyRes = await fetch(`${BASE}/api/push/subscribe`, { headers: H });
    const keyBody = await keyRes.json().catch(() => ({}));
    check(keyRes.status === 200, `publieke sleutel ophalen (${keyRes.status})`);
    check(
      typeof keyBody.publicKey === "string" && keyBody.publicKey.length > 60,
      "VAPID-publieke sleutel aanwezig"
    );

    const keys = browserKeys();
    const endpoint = `https://127.0.0.1:${MOCK_PORT}/push/${TAG}`;
    const subRes = await fetch(`${BASE}/api/push/subscribe`, {
      method: "POST",
      headers: H,
      body: JSON.stringify({ endpoint, keys }),
    });
    check(subRes.status === 201, `subscription opslaan (${subRes.status})`);
    const subBody = await subRes.json().catch(() => ({}));
    check(!!subBody.id, "subscription heeft een id");

    const bad1 = await fetch(`${BASE}/api/push/subscribe`, {
      method: "POST",
      headers: H,
      body: JSON.stringify({ endpoint: "geen-url" }),
    });
    check(bad1.status === 400, "ongeldige subscription → 400");

    const row = await prisma.pushSubscription.findUnique({
      where: { endpoint },
    });
    check(row?.endpoint === endpoint, "subscription in database");

    // ══ B. Service worker publiek ══
    const sw = await fetch(`${BASE}/sw.js`);
    const swText = await sw.text();
    check(sw.status === 200 && swText.includes("showNotification"), `sw.js publiek bereikbaar (${sw.status})`);
    const noAuthSw = await fetch(`${BASE}/sw.js`); // geen cookie nodig
    check(noAuthSw.status === 200, "sw.js zonder sessie → 200");

    // ══ C. Push via de dispatch ══
    const admin = await prisma.user.findUnique({
      where: { email: "admin@gps.local" },
      select: { id: true },
    });
    const before = received.length;
    const result = await dispatchNotification({
      title: `${TAG} pushmelding`,
      body: "Body van de push",
      severity: "warning",
      userIds: admin ? [admin.id] : [],
      channels: ["push"],
      dedupeKey: `push:${TAG}`,
    });
    check(result.push === 1, `push-delivery aangemaakt (${result.push})`);

    const delivery = await prisma.notificationChannelDelivery.findFirst({
      where: { channel: "push", title: { contains: TAG } },
    });
    check(
      delivery?.status === "sent",
      `push verzonden naar mock (status: ${delivery?.status}, error: ${delivery?.lastError ?? "-"})`
    );
    check(received.length > before, "mock-endpoint ontving web-push-verzoek");
    const last = received[received.length - 1];
    check(
      last.url.includes(`/push/${TAG}`) && last.bodyBytes > 0,
      `verzoek naar juiste endpoint met payload (${last.bodyBytes} bytes)`
    );

    // Dedupe: tweede dispatch met dezelfde sleutel → geen tweede push
    const pushCount = await prisma.notificationChannelDelivery.count({
      where: { channel: "push", title: { contains: TAG } },
    });
    const result2 = await dispatchNotification({
      title: `${TAG} pushmelding`,
      body: "Nogmaals",
      severity: "warning",
      userIds: admin ? [admin.id] : [],
      channels: ["push"],
      dedupeKey: `push:${TAG}`,
    });
    const pushCount2 = await prisma.notificationChannelDelivery.count({
      where: { channel: "push", title: { contains: TAG } },
    });
    check(
      pushCount2 === pushCount && result2.push === 0 && result2.skipped >= 1,
      `dedupe: geen tweede push (${pushCount2} deliveries)`
    );

    // 404-endpoint: subscription wordt verwijderd, delivery afgehandeld
    mode = "gone";
    const goneEndpoint = `https://127.0.0.1:${MOCK_PORT}/gone/${TAG}`;
    const goneSub = await fetch(`${BASE}/api/push/subscribe`, {
      method: "POST",
      headers: H,
      body: JSON.stringify({ endpoint: goneEndpoint, keys: browserKeys() }),
    });
    check(goneSub.status === 201, `verouderde subscription aangemaakt (${goneSub.status})`);

    const goneDelivery = await prisma.notificationChannelDelivery.create({
      data: {
        channel: "push",
        target: goneEndpoint,
        title: `${TAG} verouderd`,
        severity: "info",
      },
    });
    const goneStatus = await attemptDelivery(goneDelivery.id);
    const goneRow = await prisma.pushSubscription.findUnique({
      where: { endpoint: goneEndpoint },
    });
    check(
      goneStatus === "sent" && goneRow == null,
      `404-endpoint → afgehandeld + subscription verwijderd (status: ${goneStatus})`
    );
    mode = "ok";

    // Verwijderen: eigen subscription
    const del = await fetch(`${BASE}/api/push/subscribe`, {
      method: "DELETE",
      headers: H,
      body: JSON.stringify({ endpoint }),
    });
    const delBody = await del.json().catch(() => ({}));
    check(del.status === 200 && delBody.removed === 1, `unsubscribe (${del.status}, ${delBody.removed})`);
    const del2 = await fetch(`${BASE}/api/push/subscribe`, {
      method: "DELETE",
      headers: H,
      body: JSON.stringify({ endpoint }),
    });
    const del2Body = await del2.json().catch(() => ({}));
    check(del2Body.removed === 0, "tweede unsubscribe → 0 verwijderd");

    const delNoEndpoint = await fetch(`${BASE}/api/push/subscribe`, {
      method: "DELETE",
      headers: H,
      body: JSON.stringify({}),
    });
    check(delNoEndpoint.status === 400, "DELETE zonder endpoint → 400");

    // Zonder sessie → 401
    const noAuth = await fetch(`${BASE}/api/push/subscribe`);
    check(noAuth.status === 401, "zonder sessie → 401");

    // ══ Opruimen ══
    await prisma.notificationChannelDelivery.deleteMany({
      where: { target: { contains: `127.0.0.1:${MOCK_PORT}` } },
    });
    await prisma.pushSubscription.deleteMany({
      where: { endpoint: { contains: `127.0.0.1:${MOCK_PORT}` } },
    });
    await prisma.notification.deleteMany({ where: { title: { contains: TAG } } });

    console.log(
      process.exitCode ? "\nPUSH-TEST: MISLUKT" : "\nPUSH-TEST: ALLE CHECKS GESLAAGD"
    );
  } finally {
    server.close();
  }
}

main().catch((err) => {
  console.error("FAIL: onverwachte fout", err);
  process.exitCode = 1;
});
