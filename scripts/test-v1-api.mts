// Publieke API v1 (feature 4.9) — tests:
//  A. Key-scopes (aanmaken, wijzigen, weigeren zonder scope)
//  B. v1-endpoints zonder sessie (alleen X-API-Key): vehicles, detail, events
//  C. Cursor-paginatie, foutvorm, validatie, OpenAPI, CORS-preflight
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const TAG = `v1-${Date.now()}`;

function check(cond: boolean, msg: string) {
  if (cond) console.log(`OK: ${msg}`);
  else {
    console.error(`FAIL: ${msg}`);
    process.exitCode = 1;
  }
}

type ErrBody = { error?: { code?: string; message?: string } };

async function main() {
  const login = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identifier: "admin@gps.local", password: "Admin123!" }),
  });
  check(login.status === 200, "login");
  const cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const H = { Cookie: cookie, "Content-Type": "application/json" };

  const created: string[] = []; // key-ids voor opruiming

  // ══ A. Keys met scopes ══
  const mkKey = async (label: string, scopes: string[]) => {
    const r = await fetch(`${BASE}/api/keys`, {
      method: "POST",
      headers: H,
      body: JSON.stringify({ label, scopes }),
    });
    const body = await r.json().catch(() => ({}));
    if (body.id) created.push(body.id);
    return { status: r.status, body };
  };

  const keyVehicles = await mkKey(`${TAG}-vehicles`, ["vehicles:read"]);
  check(
    keyVehicles.status === 201 && Array.isArray(keyVehicles.body.scopes) &&
      keyVehicles.body.scopes.includes("vehicles:read"),
    `key met vehicles:read aangemaakt (${keyVehicles.status})`
  );
  const rawVehicles = keyVehicles.body.apiKey as string;
  check(!!rawVehicles, "raw key geretourneerd");

  const keyEvents = await mkKey(`${TAG}-events`, ["events:read"]);
  const rawEvents = keyEvents.body.apiKey as string;

  const keyNone = await mkKey(`${TAG}-geen-scopes`, []);
  const rawNone = keyNone.body.apiKey as string;
  check(
    keyNone.status === 201 && (keyNone.body.scopes ?? []).length === 0,
    "key zonder scopes aangemaakt"
  );

  const badScopes = await fetch(`${BASE}/api/keys`, {
    method: "POST",
    headers: H,
    body: JSON.stringify({ label: `${TAG}-banaan`, scopes: ["banana:read"] }),
  });
  check(badScopes.status === 400, "ongeldige scope bij aanmaken → 400");

  // ══ B. v1 zonder sessie (alleen key) ══
  const v1 = async (path: string, key?: string) => {
    const r = await fetch(`${BASE}/api/v1${path}`, {
      headers: key ? { "X-API-Key": key } : {},
    });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };

  const list = await v1("/vehicles?limit=100", rawVehicles);
  check(list.status === 200, `GET /v1/vehicles zonder sessie (${list.status})`);
  check(
    Array.isArray(list.body.data),
    `data-array in antwoord (${list.body.data?.length ?? 0} voertuigen)`
  );
  check(
    "nextCursor" in list.body,
    `nextCursor-veld aanwezig (${list.body.nextCursor === null ? "null" : "cursor"})`
  );

  const noKey = await v1("/vehicles");
  check(noKey.status === 401, `zonder key → 401 (${noKey.status})`);
  check(
    (noKey.body as ErrBody).error?.code === "unauthorized",
    "foutvorm {error:{code,message}} op 401"
  );

  const badKey = await v1("/vehicles", "gpta_bestaatniet");
  check(badKey.status === 401, "ongeldige key → 401");

  const noScope = await v1("/vehicles", rawNone);
  check(noScope.status === 403, `key zonder scopes → 403 (${noScope.status})`);
  check(
    (noScope.body as ErrBody).error?.code === "insufficient_scope",
    "foutcode insufficient_scope"
  );

  const wrongScope = await v1("/events", rawVehicles);
  check(
    wrongScope.status === 403 && (wrongScope.body as ErrBody).error?.code === "insufficient_scope",
    "vehicles:key op /events → 403 insufficient_scope"
  );

  // Detail
  const firstId = (list.body.data as { id?: string }[] | undefined)?.[0]?.id;
  if (firstId) {
    const detail = await v1(`/vehicles/${firstId}`, rawVehicles);
    check(detail.status === 200, `GET /v1/vehicles/[id] (${detail.status})`);
    check(
      (detail.body as { id?: string }).id === firstId,
      "detail bevat het juiste id"
    );
  } else {
    check(true, "geen voertuigen in lijst — detail-check overgeslagen");
  }

  const ghost = await v1("/vehicles/00000000-0000-4000-8000-000000000000", rawVehicles);
  check(
    ghost.status === 404 && (ghost.body as ErrBody).error?.code === "not_found",
    "onbekend voertuig → 404 met foutvorm"
  );

  // ══ C. Paginatie, events, validatie ══
  if (list.status === 200 && (list.body.data as unknown[]).length > 0) {
    const p1 = await v1("/vehicles?limit=1", rawVehicles);
    check(
      p1.status === 200 && (p1.body.data as unknown[]).length === 1 && p1.body.nextCursor,
      "cursor-paginatie: limit=1 met nextCursor"
    );
    const p2 = await v1(
      `/vehicles?limit=1&cursor=${encodeURIComponent(p1.body.nextCursor)}`,
      rawVehicles
    );
    check(p2.status === 200, `tweede pagina opent met cursor (${p2.status})`);
    const id1 = (p1.body.data as { id: string }[])[0].id;
    const id2 = (p2.body.data as { id: string }[] | undefined)?.[0]?.id;
    check(id2 !== id1, "tweede pagina bevat een andere rij");
    const badCursor = await v1("/vehicles?cursor=!!!geen-base64", rawVehicles);
    check(badCursor.status === 200, "ongeldige cursor → lege eerste pagina (geen fout)");
  }

  const events = await v1("/events?severity=warning&limit=5", rawEvents);
  check(events.status === 200, `GET /v1/events met events:key (${events.status})`);
  check(
    Array.isArray(events.body.data),
    "events-antwoord bevat data-array"
  );

  const badSeverity = await v1("/events?severity=banaan", rawEvents);
  check(badSeverity.status === 400, "ongeldige severity → 400");
  check(
    (badSeverity.body as ErrBody).error?.code === "bad_request",
    "foutcode bad_request"
  );

  const badVehicle = await v1("/events?vehicleId=geen-uuid", rawEvents);
  check(badVehicle.status === 400, "ongeldige vehicleId → 400");

  // ══ OpenAPI + CORS (publiek, zonder key) ══
  const spec = await fetch(`${BASE}/api/v1/openapi`);
  const specBody = await spec.json().catch(() => ({}));
  check(spec.status === 200, `openapi.json publiek (${spec.status})`);
  check(
    (specBody as { openapi?: string }).openapi?.startsWith("3.") === true,
    "OpenAPI3.x-spec"
  );
  check(
    !!(specBody as { paths?: Record<string, unknown> }).paths?.["/vehicles"],
    "pad /vehicles in de spec"
  );

  const preflight = await fetch(`${BASE}/api/v1/vehicles`, { method: "OPTIONS" });
  check(preflight.status === 204, `CORS-preflight → 204 (${preflight.status})`);
  check(
    preflight.headers.get("access-control-allow-origin") === "*",
    "CORS toont origin *"
  );

  // ══ Scopes wijzigen op bestaande key ══
  const patch = await fetch(`${BASE}/api/keys/${created[0]}`, {
    method: "PATCH",
    headers: H,
    body: JSON.stringify({ scopes: ["vehicles:read", "events:read"] }),
  });
  const patchBody = await patch.json().catch(() => ({}));
  check(
    patch.status === 200 && (patchBody as { scopes?: string[] }).scopes?.length === 2,
    `PATCH scopes →2 scopes (${patch.status})`
  );
  const patchBad = await fetch(`${BASE}/api/keys/${created[0]}`, {
    method: "PATCH",
    headers: H,
    body: JSON.stringify({ scopes: ["banaan"] }),
  });
  check(patchBad.status === 400, "PATCH ongeldige scope → 400");

  // Na het wijzigen: events:key werkt nu ook op /events met de eerste key
  const afterPatch = await v1("/events?limit=1", rawVehicles);
  check(afterPatch.status === 200, `gewijzigde key krijgt nu ook events (${afterPatch.status})`);

  // ══ Opruimen ══
  for (const id of created) {
    await fetch(`${BASE}/api/keys/${id}`, { method: "DELETE", headers: H }).catch(() => undefined);
  }

  console.log(
    process.exitCode ? "\nV1-API-TEST: MISLUKT" : "\nV1-API-TEST: ALLE CHECKS GESLAAGD"
  );
}

main().catch((err) => {
  console.error("FAIL: onverwachte fout", err);
  process.exitCode = 1;
});
