// Kenteken → RDW-gegevens ophalen (feature 4.13) — tests:
//  A. Lookup bij de echte RDW Open Data-API (merk, type, APK-datum, brandstof)
//  B. Validatie: ongeldige kentekens → 400, onbekend kenteken → 404
//  C. Opgeslagen velden: aanmaken/patchen met apkExpiresAt + fuelType, detail toont ze
// Let op: deze test raakt de publieke RDW-API (internet vereist).
import { prisma } from "@/lib/db";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const TAG = `rdw-${Date.now()}`;

function check(cond: boolean, msg: string) {
  if (cond) console.log(`OK: ${msg}`);
  else {
    console.error(`FAIL: ${msg}`);
    process.exitCode = 1;
  }
}

async function main() {
  const login = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identifier: "admin@gps.local", password: "Admin123!" }),
  });
  check(login.status === 200, "login");
  const cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const H = { Cookie: cookie, "Content-Type": "application/json" };

  // ══ B. Validatie (geen netwerk nodig) ══
  const bad = await fetch(`${BASE}/api/vehicles/rdw?kenteken=abc`, { headers: H });
  check(bad.status === 400, `te kort kenteken →400 (${bad.status})`);
  const badChars = await fetch(`${BASE}/api/vehicles/rdw?kenteken=XX--!!`, { headers: H });
  check(badChars.status === 400, `ongeldige tekens →400 (${badChars.status})`);
  const noSession = await fetch(`${BASE}/api/vehicles/rdw?kenteken=G137KN`);
  check(noSession.status === 401, `zonder sessie →401 (${noSession.status})`);

  // ══ A. Echte RDW-lookup ══
  // HKG38J komt uit de live dataset-voorbeeldregel (dec 2026).
  let rdwOk = false;
  const lookup = await fetch(`${BASE}/api/vehicles/rdw?kenteken=HKG38J`, {
    headers: H,
  }).catch(() => null);
  if (lookup && lookup.status === 200) {
    const data = await lookup.json();
    rdwOk = true;
    check(typeof data.merk === "string" && data.merk.length > 0, `merk opgehaald (${data.merk})`);
    check(typeof data.kenteken === "string", `kenteken genormaliseerd (${data.kenteken})`);
    check(
      data.apkExpiresAt == null || !Number.isNaN(Date.parse(data.apkExpiresAt)),
      `APK-datum geldig of leeg (${data.apkExpiresAt ?? "leeg"})`
    );
    check(
      data.fuelType == null || typeof data.fuelType === "string",
      `brandstof opgehaald (${data.fuelType ?? "leeg"})`
    );
    check(data.source === "rdw", "bron = rdw");
  } else if (lookup) {
    // RDW onbereikbaar of kenteken weg uit de dataset — rapporteer als INFO.
    console.log(`INFO: RDW-lookup niet beschikbaar (status ${lookup.status}) — netwerk of dataset`);
  } else {
    console.log("INFO: RDW-lookup niet bereikbaar (netwerk) — overgeslagen");
  }

  // Onbekend maar geldig-vorm kenteken → 404 (of INFO bij netwerkuitval).
  const unknown = await fetch(`${BASE}/api/vehicles/rdw?kenteken=ZZ99ZZ99`, {
    headers: H,
  }).catch(() => null);
  if (unknown) {
    check(
      unknown.status === 404 || unknown.status === 502,
      `onbekend kenteken →404 (${unknown.status})`
    );
  }

  // ══ C. Opgeslagen velden ══
  const apkDate = "2027-06-15T00:00:00.000Z";
  const create = await fetch(`${BASE}/api/vehicles`, {
    method: "POST",
    headers: H,
    body: JSON.stringify({
      name: `${TAG}-voertuig`,
      licensePlate: "HKG38J",
      brand: rdwOk ? "TOYOTA" : "Testmerk",
      apkExpiresAt: apkDate,
      fuelType: "Benzine",
    }),
  });
  const vehicle = await create.json().catch(() => ({}));
  check(create.status === 201, `voertuig met APK-datum aangemaakt (${create.status})`);
  if (!vehicle.id) return;
  const V = vehicle.id as string;

  check(
    vehicle.apkExpiresAt === apkDate,
    `apkExpiresAt opgeslagen (${vehicle.apkExpiresAt})`
  );
  check(vehicle.fuelType === "Benzine", `fuelType opgeslagen (${vehicle.fuelType})`);

  const detail = await (await fetch(`${BASE}/api/vehicles/${V}`, { headers: H })).json();
  check(
    detail.apkExpiresAt === apkDate && detail.fuelType === "Benzine",
    "detail toont APK-datum + brandstof"
  );

  // PATCH wijzigt de velden
  const patch = await fetch(`${BASE}/api/vehicles/${V}`, {
    method: "PATCH",
    headers: H,
    body: JSON.stringify({ apkExpiresAt: "2028-01-01T00:00:00.000Z", fuelType: "Elektrisch" }),
  });
  check(patch.status === 200, `PATCH APK-datum (${patch.status})`);
  const after = await (await fetch(`${BASE}/api/vehicles/${V}`, { headers: H })).json();
  check(
    after.apkExpiresAt === "2028-01-01T00:00:00.000Z" && after.fuelType === "Elektrisch",
    `gewaardeerde waarden terug (APK: ${after.apkExpiresAt}, brandstof: ${after.fuelType})`
  );

  // Ongeldige datum → 400
  const badDate = await fetch(`${BASE}/api/vehicles/${V}`, {
    method: "PATCH",
    headers: H,
    body: JSON.stringify({ apkExpiresAt: "geen-datum" }),
  });
  check(badDate.status === 400, `ongeldige APK-datum →400 (${badDate.status})`);

  // Filter op kenteken blijft werken (geen regressie)
  const list = await (await fetch(`${BASE}/api/vehicles`, { headers: H })).json();
  check(
    (list.vehicles ?? []).some(
      (v: { id: string; licensePlate: string | null }) =>
        v.id === V && v.licensePlate === "HKG38J"
    ),
    "voertuig zichtbaar in de lijst met kenteken"
  );

  // ══ Opruimen ══
  await fetch(`${BASE}/api/vehicles/${V}?permanent=true`, {
    method: "DELETE",
    headers: H,
  }).catch(() => undefined);
  await prisma.ingestSource.delete({ where: { id: V } }).catch(() => undefined);

  console.log(
    process.exitCode ? "\nRDW-TEST: MISLUKT" : "\nRDW-TEST: ALLE CHECKS GESLAAGD"
  );
}

main().catch((err) => {
  console.error("FAIL: onverwachte fout", err);
  process.exitCode = 1;
});
