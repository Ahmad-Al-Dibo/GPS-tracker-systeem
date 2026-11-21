// Taakvalidatie-test: API (adres → geocode → opslaan) + locatiecontrole-job.
// Draait tegen BASE_URL (standaard localhost) met de dev/productie-DB.
import { runLocationCheck } from "@/lib/jobs/location-check";
import { zonedToInstant, localDateKey } from "@/lib/jobs/schedule";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const TZ = "Europe/Amsterdam";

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
  const tag = `tv-${Date.now()}`;

  // Doelmoment: vandaag 00:00 Amsterdam (altijd in het verleden, ruim binnen lookback)
  const target = zonedToInstant(localDateKey(new Date(), TZ), "00:00", TZ);

  // ── 1. Geocoderen (externe provider; fallback bij blokkade) ──
  let lat = 52.2574, lng = 6.9242, label = "Haaksbergen (synthetisch)";
  let geocoded = false;
  try {
    const g = await fetch(
      `${BASE}/api/geocode?q=${encodeURIComponent("Karel Doormanstraat 59, Haaksbergen")}`,
      { headers: { Cookie: cookie } }
    );
    const gd = await g.json().catch(() => null);
    const first = g.ok && Array.isArray(gd?.results) ? gd.results[0] : null;
    if (first && typeof first.latitude === "number") {
      lat = first.latitude;
      lng = first.longitude;
      label = first.label ?? label;
      geocoded = true;
    }
  } catch {
    // extern falen → synthetische fallback (integratie elders gedekt)
  }
  console.log(
    `INFO: geocode Karel Doormanstraat → ${geocoded ? "extern resultaat" : "synthetische fallback"} (${label})`
  );

  // ── 2. Voertuig + GPS-punt (op locatie P = Amsterdam) ──
  const pointLat = 52.37, pointLng = 4.89;
  const veh = await (
    await fetch(`${BASE}/api/vehicles`, {
      method: "POST",
      headers: H,
      body: JSON.stringify({ name: tag, licensePlate: "TV-01" }),
    })
  ).json();
  check(!!veh.id, `voertuig aangemaakt (${veh.id ? "id" : "geen id"})`);
  if (!veh.id) return;

  const keyRes = await (
    await fetch(`${BASE}/api/keys`, {
      method: "POST",
      headers: H,
      body: JSON.stringify({ label: `tv-key-${tag}` }),
    })
  ).json();
  const apiKey = keyRes.key ?? keyRes.raw ?? keyRes.apiKey;
  const ing = await fetch(`${BASE}/api/ingest`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-API-Key": apiKey },
    body: JSON.stringify({
      name: tag,
      latitude: pointLat,
      longitude: pointLng,
      speedMps: 5,
      sampledAt: target.toISOString(),
    }),
  });
  check(ing.status === 200, `GPS-punt op doelmoment ingevoerd (${ing.status})`);

  // ── 3. Taak met twee validaties: ok (op P) + violated (in Haaksbergen) ──
  const taskRes = await fetch(`${BASE}/api/tasks`, {
    method: "POST",
    headers: H,
    body: JSON.stringify({
      title: `Taak ${tag}`,
      priority: "medium",
      dueDate: new Date().toISOString(),
      vehicleId: veh.id,
      validation: {
        type: "location_at_time",
        atTime: "00:00",
        address: "Amsterdam Centraal",
        latitude: pointLat,
        longitude: pointLng,
        geocodeStatus: "valid",
        geocodeLabel: "Amsterdam Centraal",
        message: null,
        radiusM: 150,
      },
    }),
  });
  const task = await taskRes.json().catch(() => ({}));
  check(taskRes.status === 201 && !!task.id, `taak met validatie aangemaakt (${taskRes.status})`);
  if (!task.id) return;

  // Tweede validatie (violated) via DELETE+POST niet mogelijk → direct via DB? Nee:
  // API maakt er één — voeg de tweede toe via een tweede taak met zelfde voertuig.
  const task2Res = await fetch(`${BASE}/api/tasks`, {
    method: "POST",
    headers: H,
    body: JSON.stringify({
      title: `Taak2 ${tag}`,
      priority: "medium",
      dueDate: new Date().toISOString(),
      vehicleId: veh.id,
      validation: {
        type: "location_at_time",
        atTime: "00:00",
        address: label,
        latitude: lat,
        longitude: lng,
        geocodeStatus: "valid",
        geocodeLabel: label,
        message: `{vehicle} moet aanwezig zijn in ${label}`,
        radiusM: 150,
      },
    }),
  });
  const task2 = await task2Res.json().catch(() => ({}));
  check(task2Res.status === 201 && !!task2.id, `tweede taak (violated-case) aangemaakt (${task2Res.status})`);
  if (!task2.id) return;

  // ── 4. GET: validaties teruggelezen ──
  const list = await (await fetch(`${BASE}/api/tasks`, { headers: H })).json();
  const t1 = ((list.tasks ?? []) as {
    id: string;
    validations?: { atTime?: string | null; latitude?: number | null }[];
  }[]).find((t) => t.id === task.id);
  check(
    t1?.validations?.length === 1 &&
      t1.validations[0].atTime === "00:00" &&
      t1.validations[0].latitude === pointLat,
    "GET toont validatie met tijd + coördinaten"
  );

  // ── 5. Job: eerste uitvoering ──
  const r1 = await runLocationCheck(new Date(), TZ);
  check(r1.evaluated >= 2, `job evalueert (${r1.evaluated} geëvalueerd)`);
  check(r1.ok >= 1, `ok-case: voertuig stond op locatie (${r1.ok} ok)`);
  check(r1.violated >= 1, `violated-case: voertuig niet op locatie (${r1.violated} overtreden)`);
  check(r1.notified >= 1, `melding verstuurd (${r1.notified} notifications)`);

  // ── 6. Melding terugvinden (unieke taaktitel) ──
  const notifs = await (await fetch(`${BASE}/api/notifications?limit=50`, { headers: H })).json();
  const ours = ((notifs.notifications ?? []) as { title?: string | null; message?: string | null; body?: string | null }[]).filter((n) =>
    (n.title ?? "").includes(`Locatiecontrole: Taak2 ${tag}`)
  );
  check(ours.length === 1, `exact één melding met eigen tekst ( gevonden: ${ours.length} )`);
  check(
    ours.length === 1 && (ours[0].message ?? ours[0].body ?? "").includes(label),
    "melding bevat de eigen meldingstekst/locatie"
  );

  // ── 7. Idempotent: tweede uitvoering evalueert niets opnieuw ──
  const notifCountBefore = (notifs.notifications ?? []).length;
  const r2 = await runLocationCheck(new Date(), TZ);
  check(r2.evaluated === 0, `tweede run evalueert niets opnieuw (${r2.evaluated})`);
  const notifs2 = await (await fetch(`${BASE}/api/notifications?limit=50`, { headers: H })).json();
  check(
    (notifs2.notifications ?? []).length === notifCountBefore,
    "geen dubbele meldingen bij herhaling"
  );

  // ── 8. Opruimen ──
  const del1 = await fetch(`${BASE}/api/tasks/${task.id}`, { method: "DELETE", headers: H });
  const del2 = await fetch(`${BASE}/api/tasks/${task2.id}`, { method: "DELETE", headers: H });
  check(del1.status === 200 && del2.status === 200, "taken opgeruimd (validaties cascade)");
  // Eerst soft-delete, daarna permanent (zelfde pad als de map-smoke)
  await fetch(`${BASE}/api/vehicles/${veh.id}`, { method: "DELETE", headers: H });
  const delV = await fetch(`${BASE}/api/vehicles/${veh.id}?permanent=true&confirm=true`, {
    method: "DELETE",
    headers: H,
  });
  check(delV.status === 200, `voertuig opgeruimd (${delV.status})`);

  console.log(process.exitCode ? "\nMISLUKT" : "\nALLE TASK-VALIDATION-TESTS GESLAAGD");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
