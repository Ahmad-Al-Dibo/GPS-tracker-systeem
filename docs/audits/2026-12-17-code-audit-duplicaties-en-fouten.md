# Code-audit — duplicaties, fouten/bugs en test-drift

**Datum:** 2026-12-17
**Scope:** het volledige repository `D:\AhmadAlDibo-WORKSPACE\Real-Work\GPS-tracking-system`
**Uitvoering:** senior code-audit (alleen-lezen; geen enkele wijziging aan code/config)

---

## 1. Inleiding, scope en methode

### 1.1 Scope

| Onderdeel | Bestanden | Beoordeeld |
|---|---|---|
| Next.js App Router API | `src/app/api/**` (77 route-bestanden) | volledig gelezen voor alle handelaren > 40 regels, rest gecontroleerd via grep |
| Gedeelde server-library | `src/lib/**` (45 bestanden) | volledig gelezen |
| Frontend-pagina's/components | `src/app/app/**`, `src/components/**` (grootste bestanden + gerichte greps) | deels (selectief, gericht op bugs/duplicaties) |
| Prisma | `prisma/schema.prisma` (750 regels) + migraties | volledig gelezen, gecontroleerd tegen code |
| AVL TCP-listener | `teltonika/server.mjs` (703 regels), `teltonika/selftest.mjs`, `teltonika/analyze-frame.mjs` | volledig gelezen |
| Test-/hulpscripts | `scripts/**` (33 bestanden) | alle endpoint- en assertie-patronen gecontroleerd; verdere scripts deels gelezen |
| Deploy-config | `deploy/nginx/*.conf`, `deploy/systemd/*` | gericht gecontroleerd (timeouts, headers) |
| Android-app | `android-location-agent/**` | contractgrens (`PlatformClient.kt`) gecontroleerd |

Buiten scope (zoals opgedragen): `docs/Software-Dev-Space/`.

### 1.2 Methode

1. **Structuurinventaris** — alle TS/TSX-bestanden met regelaantal, alle API-routes, alle scripts.
2. **Volledig lezen** van de kritieke paden: auth/proxy, ingest (3 varianten), trackers/devices, prullenbak/restore, jobs, rules-engine, uploads, reports, teltonika-listener.
3. **Patroon-greps** voor duplicatie: gelijknamige functies over bestanden heen (`function X`-inventaris), CRC/haversine/point-in-polygon-implementaties, `JSON.parse`, `setInterval`, `fetch`- vs `apiRequest`-gebruik, `.env`-laders, `permanent=true`-aanroepen.
4. **Typecheck** uitgevoerd: `npx tsc --noEmit --incremental false` → **geen typefouten** melden (dus de hieronder beschreven problemen zijn runtime-/logica-/ontwerpproblemen, geen compileerfouten).
5. **Cross-check testscripts tegen huidige code** (endpoint-pad, request-shape, response-asserties, opruimstappen).
6. **Geen CI aanwezig** (geen `.github/`) — testdrift kan dus onopgemerkt ontstaan; dat is bij meerdere bevindingen ook daadwerkelijk gebeurd.

Ernstgradatie bugs: **P1** = direct misbruikbaar/beveiligingslek of dataverlies; **P2** = aantoonbaar defect met functionele/consistente impact; **P3** = beperkte impact, randgeval, dode code, prestatie- of onderhoudsrisico.

---

## 2. Duplicaties

### D1 — CRC-16-implementatie gekopieerd naar 6 bestanden (waarvan 1 afwijkend)
- **Locaties:**
  - `teltonika/server.mjs:110-119` (CRC-16/IBM, poly 0xA001, init 0x0000 — leidend)
  - `teltonika/selftest.mjs:14-23` (identiek, met commentaar "dezelfde als server.mjs")
  - `scripts/test-tcp-protocol.mjs:44`
  - `scripts/test-tcp-load.mjs:30`
  - `scripts/test-load-10s.mjs:28`
  - `scripts/e2e-teltonika.mjs:20-27` — **zelfde naam, ander algoritme** (CRC-CCITT, init 0xFFFF, poly 0x1021)
- **Wat dupliceert:** byte-voor-byte dezelfde `crc16()`, in zes losse bestanden, zonder gedeelde module.
- **Ernst:** **hoog** (door de afwijkende variant in `e2e-teltonika.mjs` is de kopie al vastgelopen → zie T1).
- **Voorstel:** één gedeeld `teltonika/crc16.mjs` (of `scripts/lib/protocol.mjs`) importeren in server, selftest en alle testscripts; een assertie toevoegen dat alle implementaties dezelfde uitvoer geven voor een vaste vector.

### D2 — Haversine-implementatie ×2
- **Locaties:** `src/lib/distance.ts:7-20` (`haversineDistance`, meters, `EARTH_RADIUS_M = 6_371_000`) en `src/components/history-panel.tsx:61-69` (`haversineKm`, kilometers, `R = 6371`, `asin` i.p.v. `atan2`).
- **Wat dupliceert:** dezelfde formule, ander eenheid/constante/numeriek pad.
- **Ernst:** laag (kleine numerieke afwijking mogelijk), maar het is precies het soort dat silent divergeert.
- **Voorstel:** `history-panel.tsx` laat `haversineDistance(...)/1000` gebruiken.

### D3 — `pointInPolygon` ×2 (verschillende signaturen)
- **Locaties:** `src/lib/rules/engine.ts:101-115` (tuple-array `[lat,lon]`) en `src/lib/geofence-notify.ts:15-28` (object-array `{latitude,longitude}`).
- **Wat dupliceert:** identieke ray-casting-lus.
- **Ernst:** laag.
- **Voorstel:** één implementatie in `src/lib/geo.ts` met één representatie; de andere module mappen.

### D4 — Apparaat↔voertuig-koppeling volledig geïmplementeerd op twee plekken
- **Locaties:** `src/app/api/devices/[id]/route.ts:75-114` (`case "assign"`) en `src/app/api/trackers/[id]/route.ts:44-85` (`assignDevice()`).
- **Wat dupliceert:** "voertuig bestaat + tenancy" (`findOwnedVehicle`), "geen tweede apparaat per voertuig" (identieke foutmelding), "revoked blokkeert koppeling", `status → active` + `assignedAt`.
- **Ernst:** **middel** — de twee implementaties wijken al af (zie B9).
- **Voorstel:** `assignDevice()` verhuizen naar `src/lib/api-helpers.ts` of een `device-assignment.ts` en beide routes laten aanroepen.

### D5 — Soft-delete / purge / restore-patroon ~10× gekopieerd
- **Locaties:**
  - `src/app/api/vehicles/[id]/route.ts:171-250` (soft + permanent + confirm)
  - `src/app/api/persons/[id]/route.ts:85-155` (zelfde structuur, andere entiteit)
  - `src/app/api/locations/[id]/route.ts:92-117` (soft, geen `deletedBy`)
  - `src/app/api/ingest/sources/[name]/route.ts:47-70` (tweede endpoint dat **hetzelfde** voertuig soft-deletet, met `audit.action = "vehicle.delete"` maar andere detail-velden)
  - `src/app/api/devices/[id]/route.ts:147-170`
  - `src/app/api/entities/bulk-delete/route.ts:33-141` (drie bijna identieke transactieblokken)
  - restore-routes: `vehicles/[id]/restore/route.ts:9-40`, `persons/[id]/restore/route.ts:9-37`, `locations/[id]/restore/route.ts:9-27`
- **Wat dupliceert:** "bestaat? → al verwijderd? → `deletedAt`/`deletedBy` zetten → `logAudit` → `{ok, softDeleted}`", plus de 409/400-boodschappen ("Staat al in de prullenbak", "Alleen verwijderde records kunnen definitief worden verwijderd", `needs_confirmation`).
- **Ernst:** **middel** — het is de oorzaak dat B1 (voertuig-DELETE zonder eigenaarscontrole) en B10 hebben kunnen ontstaan: op één plek vergeten = direct lek.
- **Voorstel:** één generieke `softDeleteEntity({model, id, auth, auditAction})` + `restoreEntity(...)` in `src/lib/api-helpers.ts`; `bulk-delete` roept dezelfde helper aan.

### D6 — Job-runner-loop exact tweemaal
- **Locatie:** `src/lib/jobs/runner.ts:66-119` (deadline-check) en `src/lib/jobs/runner.ts:129-179` (location-check).
- **Wat dupliceert:** slot-creatie met P2002-afvangen, `jobRun.update` success/failed, `summary.*`, console-log — woordelijk gelijk, alleen de aangeroepen job en de logtekst verschillen.
- **Ernst:** laag (nu nog identiek), maar elke wijziging aan de idempotentie-logica moet 2× gedaan worden.
- **Voorstel:** `async function executeSlot(jobName, fn, logLine)`.

### D7 — "Na-opslag-blok" van de ingest-pipeline drieëngekopieerd
- **Locaties:**
  - `src/app/api/ingest/route.ts:148-186` (tracker-pad)
  - `src/app/api/ingest/route.ts:378-417` (legacy-pad)
  - `src/app/api/ingest/teltonika/route.ts:343-385` (hardware-pad)
- **Wat dupliceert:** afstandsberekening + `ingestSource.update` met `lastCalc*`/`totalDistanceKm`-increment, `processIngest(...)`, `publishVehiclePosition(...)` met identieke afgeleide velden (`computeSignalStatus` + `signalStatusLabel` + `moving`-regel), en `checkGeofenceTransitions(...)`.
- **Ernst:** **hoog** — de drie kopieën zijn inmiddels **niet meer synchroon**: het Teltonika-pad geeft een verouderd `vehicle`-object mee aan de regel-engine (B3), en normaliseert de heading op een andere plek niet (B20).
- **Voorstel:** één `publishIngestSideEffects({source, prev, next, sampledAt, receivedAt, hasFix})` in `src/lib/ingest-effects.ts`, aangeroepen door alle drie de paden.

### D8 — Locatie-validatie (temporary-verplichting + datumvolgorde) op twee plekken, ontbreekt op een derde
- **Locaties:** `src/app/api/locations/route.ts:122-143` (POST), `src/app/api/locations/[id]/route.ts:69-84` (PATCH), **ontbreekt in** `src/app/api/locations/batch/route.ts:10-26`.
- **Wat dupliceert:** "temporary vereist `expiresAt`", "`startsAt` ≤ `expiresAt`".
- **Ernst:** **middel** — de ontbrekende derde variant is een defect (**B32**).
- **Voorstel:** één `validateLocationWindow(d)`-functie, gebruikt door POST, PATCH en batch.

### D9 — Dedupe-batchlogica ×2
- **Locaties:** `src/app/api/locations/import/route.ts:57-78` en `src/app/api/locations/batch/route.ts:42-67`.
- **Wat dupliceert:** "alle niet-verwijderde locaties ophalen → `dedupeKey`-set → `seen`-set → teller".
- **Ernst:** laag; beide werken nu hetzelfde, maar ze kunnen divergeren.
- **Voorstel:** `dedupeAgainstDb(items, skipDuplicates)` in `src/lib/locations/import.ts`.

### D10 — Locatie-serialisatie op drie plekken
- **Locaties:** `src/app/api/locations/route.ts:91-105` (inline), `src/app/api/locations/[id]/route.ts:24-38` (`serialize()`), `src/app/api/locations/batch/route.ts:98-102` (deels).
- **Wat dupliceert:** `startsAt/expiresAt/deletedAt/createdAt/updatedAt → ISO` + `isExpired`.
- **Ernst:** laag.
- **Voorstel:** `serializeLocation()` naast `serializeRoute()` in `src/lib/locations/`.

### D11 — Zod-schemas als kopie van elkaar
- **Locaties:**
  - `personSchema` (`src/app/api/persons/route.ts:7-16`) ≡ `personUpdateSchema` (`src/app/api/persons/[id]/route.ts:8-17`)
  - `vehicleSchema` (`src/app/api/vehicles/route.ts:8-27`) ≡ `vehicleUpdateSchema` (`src/app/api/vehicles/[id]/route.ts:9-29`)
  - `locationSchema` (`src/app/api/locations/route.ts:12-24`) ≡ `locationUpdateSchema` (`src/app/api/locations/[id]/route.ts:8-20`) ≡ `batchItemSchema` (`src/app/api/locations/batch/route.ts:10-21`)
- **Wat dupliceert:** dezelfde velddefinities; alleen `default`/`optional`-verschillen.
- **Ernst:** **middel** — de batch-variant is inmiddels achterop geraakt (mist `color` en de datumregels, zie D8/B32).
- **Voorstel:** één base-schema per entiteit + `.extend()`/`.partial()` voor create/patch/batch.

### D12 — `apiRequest`-helper bestaat, maar ~40 ruwe `fetch`-blokken blijven staan
- **Locatie helper:** `src/lib/http.ts:10-38` (met expliciete commentaar dat deze module de "data?.error ?? Fout ${status}"-kopieën moest vervangen).
- **Locaties met kopieën:** `src/app/app/(fleet)/locations/page.tsx` — **12× `fetch`, 0× `apiRequest`**, met 8× de patroon `d?.error ?? \`Fout ${res.status}\`` (regels 302, 366, 384, 395, 518, 562, 648, 705); verder `tasks/page.tsx` (4×), `vehicles/[id]/page.tsx` (6×), `rules/page.tsx` (3×), `trash/page.tsx` (2×), `reports/page.tsx` (2×), `map/page.tsx` (2×), `layout.tsx` (4×).
- **Ernst:** middel (onderhoud + afwijkende foutmeldingen per pagina).
- **Voorstel:** pagina voor pagina omzetten naar `apiRequest`/`jsonRequest`; `locations/page.tsx` als eerste.

### D13 — Tracker-/device-lijst-shape op vier plekken gebouwd
- **Locaties:** `src/app/api/trackers/route.ts:48-107` (`deviceToTracker`) + `:216-257` (source-items), `src/app/api/trackers/[id]/route.ts:87-150` (`deviceDetail`) + `:152-214` (`sourceDetail`), `src/app/api/vehicles/[id]/route.ts:81-95` (devices-mapping), `src/app/api/devices/route.ts:53-86`.
- **Wat dupliceert:** label-afleiding (`label ?? Apparaat <imei.slice(-6)>`), `deviceConnectionState`, `verificationStatus`, `hardware`-object, `vehicleName = displayName ?? name`.
- **Ernst:** middel — de vier varianten leveren al subtiele verschillende velden (`lastFixAt` alleen bij source-detail = `null`, `lastKnownSpeedKmh` alleen op sommige).
- **Voorstel:** `toTrackerDto(source|device)` in `src/lib/tracker-dto.ts`.

### D14 — Legacy-mapping `unknown → never_connected` op twee plekken
- **Locaties:** `src/app/api/devices/route.ts:69` en `src/app/api/vehicles/[id]/route.ts:91`.
- **Ernst:** laag.
- **Voorstel:** helper in `tracking-state.ts` (dat expliciet "single source of truth" wil zijn).

### D15 — Datum-presetlogica ×2 met **afwijkende semantiek**
- **Locaties:** `src/app/app/(fleet)/reports/page.tsx:68-86` (`presetRange`, UTC via `toISOString().slice(0,10)`) en `src/components/history-panel.tsx:33-53` (`rangeFor`, lokale middernacht via `setHours(0,0,0,0)`).
- **Wat dupliceert:** presets "today"/"7d"/"30d"/"month".
- **Ernst:** **middel** — dezelfde knopnaam levert een ander tijdsvenster op (en UTC is bovendien fout rond middernacht → B17).
- **Voorstel:** één `datePresets.ts` met lokale-datumsberekening.

### D16 — Selectie-/categorie-filterlogica gekopieerd tussen personen- en voertuigpagina
- **Locaties:** `src/app/app/(fleet)/persons/page.tsx:101-120` (`changeCategoryFilter`, `togglePerson`, `toggleVisiblePersons`) en `src/app/app/(fleet)/vehicles/page.tsx:100-119` (`changeCategoryFilter`, `toggleVehicle`, `toggleVisibleVehicles`).
- **Wat dupliceert:** identieke `Set`-mutatie en "alleen-zichtbaren-selecteren"-logica.
- **Ernst:** laag.
- **Voorstel:** `useSelection<T>(ids)`-hook in `src/lib/`.

### D17 — Twee identieke in-memory ringbuffers
- **Locaties:** `src/lib/logger.ts:24-35` (`REQUEST_RING`, max 500) en `src/lib/error-log.ts:15-25` (`ring`, max 500, gevuld via `logger.emit` → `recordAppError`).
- **Wat dupliceert:** "laatste 500 entries bewaren + `slice(-n).reverse()`".
- **Ernst:** laag (dubbel geheugen, dubbele bron van waarheid voor de dev-pagina).
- **Voorstel:** één ring met `level`-filter.

### D18 — Sessievalidatie op twee plekken + 4× handmatige auth i.p.v. `requireAuth`
- **Locaties:** `src/proxy.ts:39-62` (query + `revokedAt` + `expiresAt`) vs `src/lib/auth-session.ts:65-87` (`getAuth`, dezelfde drie checks); `src/app/api/auth/2fa/setup/route.ts:14-15`, `.../enable/route.ts:18-19`, `.../2fa/verify` (handmatig), `src/app/api/me/route.ts:6-9` gebruiken `getAuth()` + eigen 401 i.p.v. `requireAuth()`/`jsonError`.
- **Ernst:** laag (defence-in-depth is acceptabel, maar de handmatige varianten leiden tot afwijkende statuscodes/berichten).
- **Voorstel:** `requireAuth()` overal toepassen; de proxy-commentaar ("handlers blijven hun eigen requireAuth draaien") klopt nu niet voor `/api/ingest/sources` (zie B21).

### D19 — Frame-analysetools ×2
- **Locaties:** `teltonika/analyze-frame.mjs` (gehardcodeerde hex) en `scripts/analyze-frame.mts` (leest `teltonika/server.log`); daarnaast `scripts/crc-investigation.mjs`.
- **Ernst:** laag; één van beide is al kapot (T3).
- **Voorstel:** één tool met optionele invoer (hex-argument of logbestand).

### D20 — `.env`-lader en `check()`-hulp gekopieerd in scripts
- **Locaties:** identiek blok `readFileSync(new URL("../.env", ...))` in `scripts/test-ingest.mjs:1-8`, `test-dedupe.mjs:4-11`, `test-ingest-edge.mjs:8-15`, `test-authz.mjs:9-15`, `device-status.mjs:3-9`, `e2e-teltonika.mjs:9-18`, `test-retention.mjs`, `test-load-10s.mjs`, `test-tcp-load.mjs`; `check()`-functie in o.a. `test-ingest-edge.mjs:20-23`, `test-authz.mjs:23-26`, `test-2fa.mts`, `test-trash.mts:19-…`.
- **Ernst:** laag.
- **Voorstel:** `scripts/lib/env.mjs` + `scripts/lib/check.mjs`.

**Totaal: 20 duplicatie-items.**

---

## 3. Fouten & bugs

### 3.1 P1 — Kritiek

#### B1 — IDOR: elke ingelogde gebruiker mag élk voertuig verwijderen en herstellen
- **Locatie:** `src/app/api/vehicles/[id]/route.ts:171-250` (met name het soft-delete-blok `:227-249`) en `src/app/api/vehicles/[id]/restore/route.ts:9-40`.
- **Beschrijving:** `GET` (`:66-68`) en `PATCH` (`:128-130`) controleren wél `vehicle.ownerUserId !== auth.user.id → 403`. De **DELETE** controleert dat niet: na `requireAuth()` (`:228`) wordt direct `ingestSource.update({ deletedAt, deletedBy })` uitgevoerd (`:237-240`). De restore-route doet hetzelfde (alleen `requireAuth`, `:10-11`). Ook `DELETE ...?permanent=true` mist de eigenaarscontrole — daar wordt alleen `requireAdmin()` gebruikt (`:187-188`), dus een *admin* mag alles (ok), maar de soft-delete-tak is voor elke gebruiker.
- **Ernst:** **P1** — cross-tenant dataverwijdering (soft delete → het voertuig verdwijnt uit de lijst/kaart van de eigenaar) plus `deletedBy` wordt op de dader gezet. Notitie: `src/app/api/entities/bulk-delete/route.ts:30,39,44` gebruikt wél `ownerFilter`, dus bulk is beschermd en enkelvoudig niet — een duidelijke inconsistentie.
- **Reproduktie-indicatie:** als niet-admin `DELETE /api/vehicles/<id-van-andere-gebruiker>` → `200 {ok:true, softDeleted:true}` in plaats van 403. `scripts/test-authz.mjs` test wél GET/PATCH (`:104-111`) maar **niet** DELETE → dekt dit gat niet.
- **Voorstel:** dezelfde eigenaarscontrole als GET/PATCH toevoegen (of `findOwnedVehicle`-achtige guard vóór elke write); identieke controle in `restore`; test toevoegen aan `scripts/test-authz.mjs`.

### 3.2 Aantoonbaar defect — P2 (B2–B10), aangevuld met drie P3-items die dezelfde wortel hebben (B13–B15)

#### B2 — `/api/overview` lekt cross-tenant-tellingen
- **Locatie:** `src/app/api/overview/route.ts:26-46`.
- **Beschrijving:** `openEvents` (`:28-32`) filtert alleen op `vehicle.deletedAt = null`, `openTasks` (`:34-36`) heeft **geen enkel** tenancy-filter; `recentEvents` (`:37-42`) gebruikt wél `vehicleId: { in: sourceIds }`. Resultaat: een niet-admin ziet het totaal aantal open events en taken van álle gebruikers naast zijn eigen gedeelde lijst.
- **Ernst:** P2 (informatielek, inconsistentie binnen hetzelfde antwoord).
- **Reproduktie:** als `user` inloggen → `GET /api/overview` → `openEvents`/`openTasks` > eigen aantal.
- **Voorstel:** dezelfde `ownerFilter` toepassen (`vehicle: { ownerUserId, deletedAt: null }` resp. `OR: [assigneeId, creatorId]`).

#### B3 — Teltonika-ingest evalueert regels op de **vorige** positie
- **Locatie:** `src/app/api/ingest/teltonika/route.ts:141-143` (`vehicle` opgehaald) → `:311-328` (update) → **`:343-348`** `processIngest(vehicle)`.
- **Beschrijving:** `vehicle` is vóór de `ingestSource.update` gelezen en wordt ná de update ongewijzigd doorgegeven. De regel-engine (`src/lib/rules/engine.ts:38-52`) bouwt de snapshot uit dát object: `speedMps`, `latitude`, `sampledAt` en `ageSeconds` zijn dus die van het vóórgaande frame. In het legacy-pad wordt wél de bijgewerkte `upsert`-uitvoer meegegeven (`src/app/api/ingest/route.ts:382`) en in het tracker-pad een handmatig `refreshed`-object (`:150`).
- **Gevolg:** snelheidsregels lopen één record achter; `last_seen_age_s`-regels rekenen met een ouder `sampledAt` (bij batches met lang interval → vals "stale"); `Event.startTime` (`src/lib/rules/events.ts:74`) krijgt een verouderde waarde.
- **Ernst:** P2.
- **Reproduktie:** hardware-frame met 140 km/h sturen terwijl het vóórgaande 0 km/h was → geen snelheidsevent; wél een event in het `/api/ingest`-pad met dezelfde waarden.
- **Voorstel:** `{ ...vehicle, latitude: newest.latitude, longitude: newest.longitude, speedMps: newest.speedMps, sampledAt, receivedAt }` meegeven (exact zoals het tracker-pad), of beter: D7-oplossing.

#### B4 — Rule-engine ondersteunt de geaccepteerde operators maar gedeeltelijk (stille no-op)
- **Locatie:** acceptatie `src/app/api/rules/route.ts:10` (11 operators) vs implementatie `src/lib/rules/engine.ts:124-208` en `:303-314`.
- **Beschrijving:**
  - `speed_kmh`/`latitude`/`longitude`: alleen `gt/gte/lt/lte/between`; `eq` en `neq` vallen in `default → {met:false}` (`:140`, `:201`).
  - `last_seen_age_s`: `eq/neq/between` → `met:false`.
  - `hour_of_day` (`:156-168`) en `day_of_week` (`:170-184`) **ignoreren `cond.operator` volledig** — `neq` gedraagt zich als "tussen", `day_of_week` met `value1=1,value2=5` als allowlist {ma, vr} i.p.v. bereik ma–vr.
  - `outside_days`, `enters_geofence`, `leaves_geofence` worden nergens behandeld (het geofence-blok `:288-301` kijkt alleen naar `thresholdValue`).
- **Ernst:** P2 — een gebruiker kan een regel aanmaken die **nooit** af gaat, zonder enige foutmelding.
- **Reproduktie:** regel met conditie `speed_kmh` + `eq` + `value1=50` aanmaken → API accepteert (201), engine geeft altijd `met:false`.
- **Voorstel:** `conditionSchema` beperken tot de ondersteunde operators per `field`, óf alle operators implementeren; in ieder geval een 400 bij een niet-ondersteunde combinatie.

#### B5 — PATCH-handelaren zonder validatie → Prisma-fout → HTTP 500
- **Locaties (met toenemende reikwijdte):**
  - `src/app/api/tasks/[id]/route.ts:28-65` — **elke gebruiker (creator/assignee)**; `body.title` kan elk type zijn (`:30`), `body.priority` (`:48`) geen enum-check, `body.assigneeId` (`:63`) niet-UUID/niet-bestaande gebruiker → FK-fout, `body.dueDate` garbage → `Invalid Date` → Prisma-fout. Ook `{}` levert lege `data` → Prisma-weigering.
  - `src/app/api/rules/[id]/route.ts:17-35` (admin) — `weekdays: "all"`, `enabled: "ja"`, `geofenceId`-niet-bestaand → 500.
  - `src/app/api/users/route.ts:36-59` (admin) — `userId` niet-bestaand → P2025 → 500 i.p.v. 404; body zonder `role`/`isActive` → lege `data`.
  - `src/app/api/geofences/[id]/route.ts:17-25` (admin) — `coordinates` wordt niet als JSON gevalideerd (POST `/api/geofences/route.ts:46` doet dat wél) → corrupte polygon die de engine later stilzwijgend negeert.
  - `src/app/api/settings/route.ts:31-74` (admin) — `timezone`/`unitSpeed`/`notifyInApp` worden ongevalideerd doorgeschoven; `unitSpeed: "banana"` breekt de UI, `notifyInApp: "x"` → Prisma-fout.
- **Ernst:** P2 voor `tasks/[id]` (elke gebruiker triggert een 500), P3 voor de overige (admin-only).
- **Reproduktie:** `PATCH /api/tasks/<id>` met `{"title":123}` → 500 in plaats van 400.
- **Voorstel:** overal een zod-schema (patroon bestaat al in `events/[id]:13-22`); expliciete guard tegen lege `data`.

#### B6 — N+1-query in het rapport "Tracker-beschikbaarheid"
- **Locatie:** `src/app/api/reports/route.ts:134-137`.
- **Beschrijving:** binnen de `for (const s of sources)`-lus wordt per voertuig `prisma.ingestPoint.count({ where: { sourceId } })` uitgevoerd — N queries (één per voertuig, over de hele vloot, bij elke rapport-aanroep en elke CSV-download).
- **Ernst:** P2 (prestatie; groeit lineair met vloot).
- **Reproduktie:** `GET /api/reports?type=availability` met 100 voertuigen → 100 tellingen.
- **Voorstel:** `prisma.ingestPoint.groupBy({ by: ["sourceId"], _count: true })` of `_count: { select: { points: true } }` in de bestaande `findMany`.

#### B7 — `/api/locations/import` kan de nginx-timeout overschrijden
- **Locatie:** `src/app/api/locations/import/route.ts:20,80-117` met `maxGeocode` tot 50 (`:17`), `GEOCODE_DELAY_MS = 1100` (`:20`) en `geocode()` met `FETCH_TIMEOUT_MS = 8_000` (`src/lib/geocode.ts:15`).
- **Beschrijving:** maximaal 50 × (geocode tot 8 s + 1,1 s slaap) ≈ **tot 455 s**; typisch al > 60 s. De productie-proxy heeft `location / { proxy_read_timeout 60s; }` (`deploy/nginx/gps-web.conf:104`) → 504 Gateway Timeout, terwijl de server de aanroep nog uitvoert (verspilde geocode-budget + kapotte import-flow).
- **Ernst:** P2.
- **Reproduktie:** importbestand met >25 adressen aanbieden in productie → 504.
- **Voorstel:** geocoding asynchronisch/gespreid teruggeven (poll-batch), budget drastisch verlagen, of een aparte nginx-location met ruimere timeout.

#### B8 — `backupCodesRemaining` rapporteert een te hoog aantal (off-by-one)
- **Locatie:** `src/app/api/auth/2fa/verify/route.ts:63-67` (`remaining` wordt berekend en opgeslagen) en **`:88`** `backupCodesRemaining: backupIndex !== null ? user.totpBackupCodes.length : undefined`.
- **Beschrijving:** `user.totpBackupCodes` is het array zoals het **vóór** de update uit de DB kwam (lengte 8); na gebruik blijven er 7 over. De response zegt 8.
- **Ernst:** P2 (verkeerde informatie in een security-flow; de UI tooit structureel het verkeerde restantal).
- **Reproduktie:** inloggen met backup-code → response `usedBackupCode:true, backupCodesRemaining:8` terwijl `totpBackupCodes` nu 7 bevat.
- **Voorstel:** `remaining.length` gebruiken.

#### B9 — `PATCH /api/devices/[id]` met `action:"update"` omzeilt de regel "één apparaat per voertuig"
- **Locatie:** `src/app/api/devices/[id]/route.ts:116-143` (default-tak) vs `:75-114` (assign-tak).
- **Beschrijving:** zod's default is `action: "update"` (`:10`), dus een body zonder `action` (of met `action:"update"`) met `vehicleId` slaat de controles over: geen `findFirst` naar een al gekoppeld apparaat (`:82-91`), geen check op `status === "revoked"` (`:92-94`) en geen `status: "active"`-zetting. Twee apparaten kunnen zo aan hetzelfde voertuig hangen — iets wat de ingest en de UI ("Eén actief apparaat per voertuig", `vehicles/route.ts:70-71`) wel aannemen.
- **Ernst:** P2 (data-integriteit + afwijkend gedrag tussen twee routes; zie ook D4).
- **Reproduktie:** `PATCH /api/devices/<B>` met `{"vehicleId":"<voertuig-met-apparaat-A>"}` → `200` en beide apparaten gekoppeld.
- **Voorstel:** default-tak delegeert naar dezelfde `assignDevice()`-functie als `trackers/[id]`.

#### B10 — Routes en locaties hebben géén enkele toegangscontrole ondanks `createdById`
- **Locaties:** `src/app/api/routes/[id]/route.ts:11-24` (GET), `:26-83` (PATCH), `:85-106` (DELETE), `src/app/api/routes/[id]/duplicate/route.ts:10-56`, `src/app/api/routes/route.ts`, `src/app/api/locations/[id]/route.ts:40-117`, `src/app/api/locations/route.ts:42-177`.
- **Beschrijving:** grep op `createdById|createdBy` levert **alleen writes** op (4 treffers: `locations/route.ts:158`, `locations/batch/route.ts:85`, `routes/route.ts:39`, `routes/[id]/duplicate/route.ts:28`) — lezen wordt nergens gecontroleerd. Elke ingelogde gebruiker kan dus andermans routes bekijken, hernoemen, punten vervangen, dupliceren en verwijderen, en idem voor beheerde locaties. Overal elders in de codebase (voertuigen, apparaten, trackers, categorieën, history-views, API-keys) wordt wél gecontroleerd.
- **Ernst:** P2 (cross-tenant schrijftoe-gang; als de modules bewust gedeeld zijn, dan is `createdById` dode data en moet dat expliciet gedocumenteerd worden).
- **Reproduktie:** als `user` → `PATCH /api/routes/<van-admin>` met `{"name":"gekapt"}` → 200.
- **Voorstel:** `createdById === auth.user.id || admin`-guard toevoegen (of expliciet "gedeeld domein"-besluit vastleggen en `createdById` verwijderen).

#### B13 — `getFirstAdminId()` kan lege string retourneren → onbehandelde FK-fout
- **Locatie:** `src/lib/rules/events.ts:99` (`creatorId: source.ownerUserId ?? (await getFirstAdminId())`) en `:213-219` (`return admin?.id ?? ""`).
- **Beschrijving:** zonder admin-gebruiker (of bij een eigenaar-loos voertuig zonder admins) wordt `creatorId: ""` in `task.create` gezet → Prisma/DB FK-fout → throw in `handleViolation` → `processIngest` reject (wordt gevangen door `.catch(console.error)` in de ingest-route, maar de taak ontbreekt en er komt een rauwe stack in de log). De regel is bovendien niet-definitief: `Task.creatorId` is verplicht (`schema.prisma:686`).
- **Ernst:** P3.
- **Voorstel:** geen taak aanmaken als er geen geldige `creatorId` is, of een expliciete throw met duidelijke melding.

#### B14 — Check-then-create op unieke velden → P2002 → 500 in plaats van 409
- **Locaties:**
  - `src/app/api/vehicles/route.ts:167-176` (unieke `name`)
  - `src/app/api/devices/route.ts:105-131` (unieke `imei`/`simulatorId`)
  - `src/app/api/trackers/route.ts:303-320` (serial + naam)
  - `src/app/api/ingest/route.ts:300-337` (naam-upsert met voorafgaande eigenaarscheck)
  - `src/app/api/trackers/enroll/route.ts:151-165` (unieke `externalId`; hier wél gevangen → 500)
- **Beschrijving:** de check en de creatie zitten niet in één transactie; bij gelijktijdige aanroepen gooit de unique-constraint `P2002`, die door geen van deze handlers wordt afgevangen → Next.js 500 met stack in de log. Bij `ingest` is er bovendien een venster waarin de eigenaarscheck (`:301-311`) al gepasseerd is maar de upsert (`:313`) een bron van een *andere* eigenaar kan bijwerken.
- **Ernst:** P3 (race, klein venster) — de takeover-risico-tak is P2 als hij geraakt wordt.
- **Voorstel:** `try/catch` met P2002 → 409, of `create` met vangnet; bij ingest de eigenaarstoewijzing in de `upsert.update`-tak meenemen.

#### B15 — Idempotentie op `eventId` is eigenaar-scoped, de DB-constraint is globaal
- **Locatie:** `src/app/api/ingest/route.ts:282-293` (`findFirst({ eventId, ownerUserId: userId })`) vs `prisma/schema.prisma:190` (`eventId String? @unique`).
- **Beschrijving:** als een **andere** API-key-eigenaar hetzelfde `event_id` gebruikt, vindt de dedupe-check niets, waarna de upsert `eventId` zet op een rij die al een ander `eventId` draagt → unique-violation → 500 "Opslag mislukt". Hetzelfde geldt omgekeerd voor een eigenaar-loze rij.
- **Ernst:** P3 (randgeval, maar het is precies het pad dat "herverzending" heet te absorberen).
- **Voorstel:** dedupe globaal op `eventId` doen (met eigenaarscheck erna) of de constraint beperken tot `@@unique([eventId, ownerUserId])`.

### 3.3 P3 — Beperkte impact, dode code, consistentie

#### B11 — `?limit=abc` → `NaN` → Prisma-validatiefout → 500
- **Locaties:**
  - `src/app/api/notifications/route.ts:12` — `Math.min(100, Math.max(1, Number("abc")))` = `NaN` → `take: NaN`.
  - `src/app/api/events/route.ts:16` — idem.
- **Beschrijving:** dezelfde bug is elders wél gerepareerd (`src/app/api/ingest/sources/[name]/route.ts:87-89` met expliciete commentaar "Niet-numerieke waarden (bv. ?limit=abc) gaven NaN → Prisma-fout (500)"), maar niet op de twee andere plekken toegepast.
- **Ernst:** P3 (alleen geauthenticeerd, makkelijk te triggeren, geen datarisico).
- **Reproduktie:** `GET /api/notifications?limit=abc` → 500.
- **Voorstel:** gedeelde `parseLimit(raw, {min, max, fallback})`-helper in `src/lib/http.ts`.

#### B12 — Filter `?vehicleId=` wordt bij niet-admins stilzwijgend genegeerd
- **Locatie:** `src/app/api/events/route.ts:22` (`where.vehicleId = vehicleId`) en `:38` (`where.vehicleId = { in: ownSources }`) — de tweede toewijzing overschrijft de eerste.
- **Beschrijving:** een niet-admin die specifiek op één voertuig filtert krijgt gewoon de volledige eigen lijst terug; het antwoord klopt niet met het verzoek (geen foutmelding).
- **Ernst:** P3.
- **Voorstel:** `vehicleId`-filter samenvoegen (`{ in: [...] , equals: vehicleId }` of intersectie).

#### B16 — Dode code / niet-gebruikde bouwstenen
- `src/lib/rules/events.ts:225-257` — `processStaleEvents()` wordt nergens aangeroepen (grep: alleen de definitie); het commentaar verwijst naar een niet-bestaande `finalizeEvent` (`:107`).
- `src/lib/presence.ts` (hele bestand, 41 regels) — `computeWorkerStatus` nergens geïmporteerd; `ShareLike.sharingEnabled` bestaat niet in `schema.prisma`.
- `src/lib/config.ts:20-22` — `OFFLINE_AFTER_MS`, `HEARTBEAT_INTERVAL_MS`, `STALE_MS` worden nergens gebruikt (commentaar "nog in gebruik door presence.ts / oude routes" klopt niet meer).
- `prisma/schema.prisma:150` `Session.lastHeartbeatAt` wordt alleen bij creatie geschreven (`src/lib/auth-session.ts:46`) en nooit bijgewerkt; de sliding expiration in `src/proxy.ts:70-86` gebruikt `expiresAt`. De kolom is dus write-only.
- `src/app/api/ingest/route.ts:149` — `if (!source.deletedAt)` is altijd waar (het vorige blok `:48-53` returned al 401 bij `deletedAt`).
- **Ernst:** P3. **Voorstel:** opruimen of expliciet als "mogelijke uitbreiding" markeren.

#### B17 — Datum-presets in rapporten gebruiken UTC → off-by-one rond middernacht/maandsbegin
- **Locatie:** `src/app/app/(fleet)/reports/page.tsx:68-86`.
- **Beschrijving:** `iso(d) = d.toISOString().slice(0, 10)` is de **UTC**-datum; `month` gebruikt wel `new Date(lokale maand, 1)` maar converteert daarna naar UTC. Voor `Europe/Amsterdam` levert "vandaag" tussen 00:00 en 01:00 lokale tijd gisteren op, en "deze maand" begint op de laatste dag van de vorige maand. Dezelfde presets in `history-panel.tsx:33-53` gebruiken wél lokale middernacht → twee systemen, twee uitkomsten (zie D15).
- **Ernst:** P3. **Voorstel:** lokale `YYYY-MM-DD` berekenen (bv. `en-CA`-formatter zoals `src/lib/jobs/schedule.ts:37-44` dat al doet).

#### B18 — Upload-Range-aanroep: suffix-ranges verkeerd gelezen
- **Locatie:** `src/app/api/uploads/[id]/route.ts:42-46`.
- **Beschrijving:** `bytes=-500` (laatste 500 bytes) wordt gelezen als `start=0, end=499` (eerste 500 bytes). Daarnaast: als `start >= info.size` valt de code terug op een volledige 200-respons in plaats van 416 Range Not Satisfiable.
- **Ernst:** P3 (werkt alleen voor pdf-viewers die ranged lezen).
- **Voorstel:** RFC 7233-suffix afhandelen; 416 bij ongeldige range.

#### B19 — Batch-endpoint uploads: `resolveDocumentEntityAccess` in een lus
- **Locatie:** `src/app/api/uploads/route.ts:145-161`.
- **Beschrijving:** tot 100 ids × (1-2 queries per id) = tot 200 sequentiële queries per aanroep.
- **Ernst:** P3. **Voorstel:** per `entityType` één `findMany` met `id: { in: ids }` en daarna filteren op owner.

#### B20 — Snelheid/heading-normalisatie inconsistente in het Teltonika-pad
- **Locatie:** `src/app/api/ingest/teltonika/route.ts`.
- **Beschrijving:**
  - clamp: schema clamt naar `[0, 2000]` m/s (`:30-35`), opslag in `IngestPoint` clamp't naar `[0, 200]` (`:221`), de voertuig-update gebruikt `newest.speedMps` **zonder** extra clamp (`:316`) → `IngestSource.speedMps` kan 2000 m/s (7200 km/h) bevatten; `vehicles/route.ts:123` rekent dat dan om naar 7200,0 km/h.
  - heading: `sourceHeading` wordt netjes naar 0-360 genormaliseerd (`:299`), maar `publishVehiclePosition` stuurt `newest.heading` rauw mee (`:367`) → kaarticoon-rotatie kan 65535° zijn.
- **Ernst:** P3. **Voorstel:** één `normalizeSpeed`/`normalizeHeading` gebruiken voor alle drie de doelen.

#### B21 — `/api/ingest/sources` roept geen `requireAuth` aan
- **Locatie:** `src/app/api/ingest/sources/route.ts:12-18`.
- **Beschrijving:** de handler gebruikt `getAuth()` en vult bij geen sessie een niet-bestaande `ownerUserId` in → `{sources: []}` in plaats van 401. Gedeeltelijk gered door de proxy (`src/proxy.ts:15-27`), maar dat spreekt de eigen commentaar in `proxy.ts:13-14` ("handlers blijven hun eigen requireAuth draaien") tegen en maakt de route afhankelijk van één verdedigingslaag.
- **Ernst:** P3. **Voorstel:** `requireAuth()` toevoegen en 401 retourneren.

#### B22 — Niet-admin kan elk **persoon** verwijderen/bewerken (ontwerpkeuze, maar ongedocumenteerd)
- **Locaties:** `src/app/api/persons/[id]/route.ts:56-78,85-155`, `src/app/api/entities/bulk-delete/route.ts:58-81`.
- **Beschrijving:** `Person` heeft geen eigenaarskolom (`schema.prisma:274-297`) en er wordt nergens gecontroleerd; elke ingelogde gebruiker kan dus elke persoon soft-deleten/purgen en koppelingen wijzigen. Hetzelfde geldt voor geofences (admin-only, ok) en regels (leesbaar door iedereen, `src/app/api/rules/route.ts:44-60`). Dit is consistent binnen de "personen zijn gedeeld"-aanname, maar botst met de multi-tenancy die elders wél wordt afgedwongen.
- **Ernst:** P3 (ontwerpbesluit, documenteren) — of P2 als personen als tenant-data bedoeld waren.
- **Voorstel:** expliciete besluitvastlegging in `docs/beslissingen/` + tenancy toevoegen als dat de bedoeling is.

#### B23 — `settings`-route schrijft bij lezen (find-or-create) → race
- **Locatie:** `src/app/api/settings/route.ts:11-14` (GET) en `:26-29` (PATCH).
- **Beschrijving:** twee gelijktijdige verzoeken zonder settings-rij → beide `create` → unique-violation op `orgKey` → 500.
- **Ernst:** P3 (alleen eerste aanroep na seed-reset). **Voorstel:** `upsert` of `create` met P2002-afvangen.

#### B24 — `events/[id]`: `assignedUserId` niet gevalideerd op bestaan
- **Locatie:** `src/app/api/events/[id]/route.ts:107-115`.
- **Beschrijving:** zod controleert alleen UUID-formaat; een niet-bestaand id → FK-fout → 500 (in een route die verder wél zod gebruikt).
- **Ernst:** P3. **Voorstel:** `findFirst` op `User` → 400/404.

#### B25 — Afstandsregistratie: race op `lastCalc*`
- **Locaties:** `src/app/api/ingest/route.ts:111-146` en `:351-376`, `src/app/api/ingest/teltonika/route.ts:301-328`.
- **Beschrijving:** `totalDistanceKm`/`currentKm` zijn atomair (`increment`), maar `lastCalcLat/Lon/At` worden als read-modify-write gezet. Twee gelijktijdige batches lezen dezelfde `lastCalc*` → de tweede rekent de afstand tot de eerste batch niet mee (verlies) of juist dubbel (bij out-of-order). De `MAX_GAP_M`-wachter (`src/lib/distance.ts:57-59`) vangt de grote sprongen, niet de kleine.
- **Ernst:** P3. **Voorstel:** conditional update (`updateMany` met `lastCalcAt: { lt: sampledAt }`) of één transactie met `SELECT ... FOR UPDATE`.

#### B26 — N queries per GPS-punt in de side-effect-pad (prestatie)
- **Locaties:** `src/lib/rules/events.ts:21` (`loadActiveRules()` bij elke ingest wanneer geen `rules` is meegegeven — de drie routes geven nooit `rules` mee), `src/lib/geofence-notify.ts:55-78` (alle geofences + alle admins per punt).
- **Beschrijving:** bij 10 GPS-punten/s zijn dat 20 extra queries/s, terwijl de inhoud (regels/geofences/admins) zelden verandert.
- **Ernst:** P3. **Voorstel:** korte TTL-cache (5-30 s) of één `IN`-query voor ontvangers.

#### B27 — Geen transactie bij het aanmaken van events → dubbele events mogelijk
- **Locatie:** `src/lib/rules/events.ts:38-80`.
- **Beschrijving:** cooldown-check (`findFirst`) en `create` staan niet in een transactie en er is geen unieke constraint op `(vehicleId, ruleId, startTime)`. Twee gelijktijdige ingest voor hetzelfde voertuig → twee identieke events. De TTL-cooldown (5 min) voorkomt herhaling náást elkaar, niet simultaan.
- **Ernst:** P3. **Voorstel:** `createMany` met `skipDuplicates` op een unieke index, of transactie.

#### B28 — Paginering/inconsistentie in lijst-endpoints
- **Locaties:** `src/app/api/locations/route.ts:88` (`take: 500`, geen offset), `src/app/api/persons/route.ts:23` (geen limiet), `src/app/api/reports/route.ts:59-69,100-103,128-131,162-165` (onbeperkte `findMany`), `src/app/api/trackers/route.ts:276-284` (`total`/`hasMore` worden berekend vóór de `connection`-filter → tellen klopt niet bij een actieve filter).
- **Ernst:** P3. **Voorstel:** `limit`/`offset`-patroon uit `vehicles/route.ts:34-44` hergebruiken; `total` pas ná filtering.

#### B29 — Health-check versie is altijd `"unknown"`
- **Locaties:** `src/app/api/health/route.ts:12-19` (`pkg.version`) en `package.json` (heeft **geen** `version`-veld).
- **Ernst:** P3. **Voorstel:** `version` toevoegen aan `package.json`.

#### B30 — Proxy: sliding-expiration-update niet in try/catch
- **Locatie:** `src/proxy.ts:70-86`.
- **Beschrijving:** de sessie-query is wél gevangen (`:40-55`), de `prisma.session.update` (`:73-76`) niet — een DB-fout tijdens verlenging breekt de middleware in plaats van met een 501/500-netjes antwoord te komen.
- **Ernst:** P3. **Voorstel:** zelfde foutafhandeling als de query.

#### B31 — `content-length`-controle upload is te laat/omzeilbaar
- **Locatie:** `src/app/api/uploads/route.ts:61-64` en `:79-81`.
- **Beschrijving:** zonder `content-length`-header (chunked) wordt de controle overgeslagen en `req.formData()` laadt de hele body in geheugen vóór `file.size` gecheckt wordt; nginx begrenst wel op 16 m (`deploy/nginx/gps-web.conf:46`), de app zelf niet.
- **Ernst:** P3 (alleen achter een proxy die de header wel zet).
- **Voorstel:** hard cap tijdens lezen of `maxDuration`/body-limiet afdwingen.

#### B32 — Batch-import slaat de locatieregels over (temporary zonder vervaldatum mogelijk)
- **Locatie:** `src/app/api/locations/batch/route.ts:10-26` (geen window-validatie) en `:69-91` (direct `create`).
- **Beschrijving:** POST `/api/locations` (`src/app/api/locations/route.ts:122-143`) en PATCH `/api/locations/[id]` (`:69-84`) eisen bij `type: "temporary"` een `expiresAt` en `startsAt ≤ expiresAt`; de batch-route kent die regels niet. Een import kan dus een tijdelijke locatie **zonder** vervaldatum in de DB zetten — en volgens `activeLocationWhere` (`locations/route.ts:27-40`) is zo'n rij permanent "actief" (geen `expiresAt > nu`-voorwaarde die voldoet, `isExpired` wordt `false`). Ook `color` ontbreekt in `batchItemSchema`.
- **Ernst:** P3 (zichtbaar in de UI als "permanent actief" waar "tijdelijk" bedoeld was).
- **Reproduktie:** `POST /api/locations/batch` met één item `{type:"temporary", name, address, latitude, longitude}` zonder `expiresAt` → `201`, rij in `GET /api/locations?status=active`.
- **Voorstel:** gedeelde `validateLocationWindow()` (zie D8) toepassen in alle drie de routes.

**Totaal: 1 P1, 9 P2, 22 P3 = 32 fouten/bugs.**

---

## 4. Test-drift

#### T1 — `scripts/e2e-teltonika.mjs` kan niet slagen: ander CRC-algoritme dan de server
- **Locatie:** `scripts/e2e-teltonika.mjs:20-27` (CRC-**CCITT**, init `0xFFFF`, poly `0x1021`) tegenover `teltonika/server.mjs:110-119,513-524` (CRC-**16/IBM**, init `0x0000`, poly `0xA001`).
- **Gevolg:** de server verwerpt het frame (`crc mismatch, frame dropped`), stuurt `ACK = 0`, en de test faalt bij stap 6 met `MISLUKT: ACK = 0` (`e2e-teltonika.mjs:181`). De overige scripts (`test-tcp-protocol.mjs:44`, `test-tcp-load.mjs:30`, `test-load-10s.mjs:28`, `selftest.mjs:14`) gebruiken wél het juiste algoritme → de test is kapot sinds de kopie uiteenliep, en wordt nergens automatisch gedraaid (geen npm-script, geen CI).
- **Ernst:** hoog voor de testdekking (de enige e2e-dekking van de hardware-flow).
- **Voorstel:** gedeelde `crc16` (D1) + `e2e-teltonika.mjs` opnemen in `package.json`.

#### T2 — Opruimstappen van drie oudere scripts missen `confirm=true`
- **Locaties:**
  - `scripts/test-authz.mjs:171` — `DELETE /api/vehicles/<id>?permanent=true`
  - `scripts/test-tcp-load.mjs:207` — idem
  - `scripts/test-load-10s.mjs:166` — idem
- **Gevolg:** de huidige handler geeft zonder `confirm=true` een `409 needs_confirmation` (`src/app/api/vehicles/[id]/route.ts:204-213`) → de testvoertuigen worden **niet** opgeruimd en blijven in de prullenbak staan. De recentere scripts zijn wél bijgewerkt (`test-trash.mts:319-333,347`, `test-uploads.mjs:170`, `test-history.mjs:129`, `test-map-smoke.mts:219`, `test-task-validation.mts:187`) → duidelijke half-bijgewerkte migratie.
- **Ernst:** middel (vuil in de test-DB, confetterende prullenbak, latere tests falen op "Naam bestaat al").
- **Voorstel:** `&confirm=true` toevoegen + een gedeelde `purgeVehicle()`-helper.

#### T3 — `scripts/analyze-frame.mts` leest een bestand dat niet bestaat
- **Locatie:** `scripts/analyze-frame.mts:5` (`readFileSync("teltonika/server.log")`) — `teltonika/` bevat alleen `analyze-frame.mjs`, `selftest.mjs`, `server.mjs`, `*.cmd` (gecontroleerd: `Test-Path teltonika\server.log` = `False`).
- **Gevolg:** script stopt direct met "Geen 1205-byte frame gevonden in server.log".
- **Ernst:** laag (eenmalig hulpmiddel), maar het illustreert T5.

#### T4 — 17 van de 33 scripts hebben geen npm-script en er is geen CI
- **Locatie:** `package.json:5-30` bevat 14 testscripts; **geen** entry voor `test-authz.mjs`, `test-uploads.mjs`, `test-history.mjs`, `test-stream.mjs`, `test-retention.mjs`, `test-ingest.mjs`, `test-ingest-edge.mjs`, `test-dedupe.mjs`, `test-tcp-protocol.mjs`, `test-tcp-load.mjs`, `test-load-10s.mjs`, `e2e-teltonika.mjs`, `test-dev.mjs` (plus `analyze-frame.mts`, `crc-investigation.mjs`, `device-status.mjs`, `screenshots.mts`). Er is geen `.github/`-map.
- **Gevolg:** precies de scripts die het drift-vertoont (T1, T2, T3) zijn de niet-gedraaide.
- **Ernst:** middel (proces). **Voorstel:** `test:*`-scripts toevoegen voor alles wat draait tegen een dev-server, plus een minimale CI-workflow die `typecheck`, `lint` en de niet-destructieve tests draait.

#### T5 — `health`-versie en enkele commentaren lopen achter op de code
- `src/app/api/health/route.ts:12-19` leest `package.json.version` dat niet bestaat → `version: "unknown"` (B29).
- `src/app/api/ingest/route.ts:149` commentaar/conditie die na de 401-guard overbodig is (B16).
- `src/lib/rules/events.ts:107` verwijst naar `finalizeEvent` (bestaat niet); `:221-224` beschrijft een "periodieke check" die nooit aangeroepen wordt.
- `src/lib/config.ts:19` beweert dat de legacy-constantes "nog in gebruik" zijn (B16).
- **Ernst:** laag. **Voorstel:** commentaar bijwerken bij elke refactor.

*Opmerking:* `scripts/e2e-api.mts:54-60` (negatieve test op `/api/auth/register`) en `test-ingest.mjs:18` (gecorrumpeerde timestamp) zijn **geen** drift — die zijn bewust zo opgezet en komen overeen met de huidige code.

---

## 5. Samenvattende ranglijst — top-10 prioriteiten

| # | Item | Categorie | Ernst | Waarom eerst |
|---|---|---|---|---|
| 1 | **B1** IDOR: `DELETE /api/vehicles/[id]` + restore zonder eigenaarscontrole | Fout | **P1** | Cross-tenant verwijderen/herstellen door elke gebruiker; één regel toevoegen en direct dicht. |
| 2 | **D7 + B3** Ingest-side-effectblok ×3 gekopieerd, Teltonika-pad evalueert regels op verouderde data | Duplicatie + Fout | P2 | Treft de belangrijkste datastroom; tegelijk de belangrijkste duplicatie. |
| 3 | **D4 + B9** Device-koppeling ×2 met afwijkend gedrag (één-apparaat-per-voertuig te omzeilen) | Duplicatie + Fout | P2 | Faaltregel voor de hardware-flotter, nu op twee plekken ongelijk. |
| 4 | **B2** `/api/overview` tenancy-lek (`openEvents`, `openTasks`) | Fout | P2 | Eén filter toevoegen; direct data-lek dicht. |
| 5 | **B5** Ongevalideerde PATCH-bodies → 500 (met name `tasks/[id]`) | Fout | P2 | Elke gebruiker triggert serverfouten; zod-patroon bestaat al. |
| 6 | **D1 + T1** CRC-16 ×6, waarvan één afwijkend → e2e-test kapot | Duplicatie + Drift | P2 | Bevestigt dat kopieën hier al vastlopen; gedeelde module + test repareren. |
| 7 | **B4** Rule-engine ondersteunt de geaccepteerde operators niet (stille no-op) | Fout | P2 | Regels die nooit afgaan zonder foutmelding = vertrouwensverlies. |
| 8 | **B10** Routes/locaties zonder toegangscontrole ondanks `createdById` | Fout | P2 | Cross-tenant schrijftoe-gang; ofwel beveiligen, ofwel ontwerp vastleggen. |
| 9 | **B7** Geocode-import > nginx-timeout (60 s) | Fout | P2 | Import-flow breekt in productie bij grotere bestanden. |
| 10 | **T2 + T4** Testdrift (missing `confirm=true`, 17 scripts + geen CI) | Drift | P2 | Zonder draaiende tests komen B1-B10 ongemerkt terug; laagste kosten, hoogste hefboom. |

**Runner-up (net buiten top-10):** B6 (N+1 in reports), B8 (`backupCodesRemaining` off-by-one), D5/D11 (soft-delete- en schema-kopieën die B1/B32 hebben veroorzaakt), B17 (UTC-presets).

---

## 6. Samenvatting

| Categorie | Aantal |
|---|---|
| Duplicaties | **20** |
| Fouten & bugs — P1 | **1** |
| Fouten & bugs — P2 | **9** |
| Fouten & bugs — P3 | **22** |
| **Totaal bugs** | **32** |
| Test-drift-items | **5** |

Alle bevindingen zijn uitsluitend gerapporteerd; er is geen enkel bestand buiten dit rapport gewijzigd.
