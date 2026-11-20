# Code Review — 19 november 2026

Diepgaande review van de werkboom (inclusief de **niet-gecommitte** wijzigingen).
Twee sporen: (A) security/robustness van de Next.js API-laag, (B) GPS-pipeline en
frontend data-flow. Uitgevoerd naast `npm run typecheck` ✅ en `npm run lint` ✅
(beide schoon); alle bevindingen hieronder zijn met de code geverifieerd.

> **STATUS 2026-11-20 (bijgewerkt):** fixes #1 (deels — parser-clamp + skip-and-count
> in `teltonika/server.mjs`, zod-clamp in `ingest/teltonika`), #2 (XFF-rate-limit
> bypass via `src/lib/client-ip.ts`), #3 (IDOR `vehicleId` via `findOwnedVehicle`
> + null-owner-guards in ingest/enroll) en #5 (verify/revoke `revokedAt`-asymmetrie)
> zijn **toegepast en getest** (`test-tcp-protocol.mjs` 29/29 incl. 3 nieuwe
> regressiegevallen; e2e/trash/locations/dedupe/ingest-edge groen). Open:
> #4 (rate-limit-dekking), #6 (event_id-DoS), #7 (source-squatting), #8 (posities-race),
> #10–#18 (P2/P3) en de P1-onderdelen van #1 (rules-engine, event-spam).

> **STATUS 2026-11-20 — Phase 5:** daarnaast gefixt: #4 (limiters op ingest +
> geocode + nginx limit_req), #8 (atomische km-accumulatie + conditional
> position-update), #11 (/api/gps auth + cap), #12 (gps-server-config admin-only),
> #13 (zod-limieten, NaN-grens, env-guard), #14 (timing-safe login), #15
> (bucket-cap), #16 (P2002-herkansing sessies), #17 (metadata admin-only,
> displayName-fix, deletedAt-filter), #18 (correlation-id-cap). Nog open:
> #6 (event_id-DoS), #7 (source-squatting), #10 (manual-tracker default
> verified), #9-deels (P1: rules-engine, event-spam).

---

## Samenvatting

| Ernst | Aantal | Kern |
|---|---|---|
| 🔴 P0/P1 hoog | 9 | ACK-0 retry-loops (dataverlies), rate-limit bypass, IDOR/tenancy, dode regel-engine |
| 🟠 P2 medium | ~12 | event-spam, polling-fouten, breukbare paginering, ontbrekende indexes |
| 🟢 P3 laag | ~15 | zod-gaten, timing-enumeratie, sessie-quirks, docs-drift |

Hardere basis: default-deny `proxy.ts` met per-handler guards (60 routes gescand),
constante-tijd ingest-key compare, gehashte API-keys, geen secrets in code,
`.env` gitignored, dedupe `(deviceId, recordHash)` NULL-safe, overal
`safeParse`, geen CORS, security headers in nginx + Next.

---

## A. Security & API-laag

### A1 — Hoog

1. **Rate-limit volledig omzeilbaar via `X-Forwarded-For`**
   - `src/app/api/auth/login/route.ts:19-23,34-43` neemt het **eerste** XFF-element;
     `deploy/nginx/gps-web.conf:50` doet `$proxy_add_x_forwarded_for` (append) →
     de aanvaller kiest de IP-sleutel.
   - Beide limieten (5/identifier, 20/IP per 15 min) zijn daarmee nutteloos.
     Zelfde fout in `src/app/api/trackers/enroll/route.ts:36-40`.
   - **Fix:** `x-real-ip` (nginx zet die op `$remote_addr`, `gps-web.conf:40,49`)
     of het **laatste** XFF-hop nemen.

2. **Cross-tenant vehicle-linking (IDOR op `vehicleId`)**
   - `src/app/api/trackers/[id]/route.ts:57-61, 272-283` en
     `src/app/api/devices/[id]/route.ts:79-82, 121-124`: vehicle wordt opgezocht
     **zonder `ownerUserId`-check** → elke eigenaar kan koppelen aan andermans
     voertuig (GPS-punten belanden bij het slachtoffer).
   - De `default`-actie omzeilt bovendien de one-active-device-per-vehicle-regel
     en de revoked-guard die `assign` wél heeft (`:84-96` vs `:118-139`);
     `connect` (`:44-60`) laat elke ingelogde gebruiker een device activeren.
   - Ook `src/app/api/devices/route.ts:134-141` (device-aanmaak met `vehicleId`)
     niet gecontroleerd → i.c.m. `src/lib/tracker-identity.ts:126-130` +
     `ingest/teltonika/route.ts:128-130,201-219` schrijft de tracker rechtstreeks
     in het slachtoffer-voertuig.
   - Verminderend: geen publieke registratie (`proxy.ts:3`), accounts zijn
     admin-aangemaakt — het is een echte tenancy-fout, geen volledige takeover.

3. **Ownerless-resource takeover bij ingest & enroll**
   - `src/app/api/ingest/route.ts:241`: bron met `ownerUserId == null` is
     schrijfbaar door **elke** API-key (upsert `:248-272`).
   - `src/app/api/trackers/enroll/route.ts:83,109`: `ownerUserId === null` telt
     als "eigenaar" → elke API-key kan zo'n tracker's `trackerKey` roteren.
   - Ownerless rijen bestaan echt: `prisma/schema.prisma:231` (`onDelete: SetNull`).
   - Inconsistentie: `api-helpers.ts:54,63` en `ingest/sources/[name]/route.ts:19,54`
     behandelen null-owner juíst als *niet* toegankelijk voor non-admins.

### A2 — Middel

4. **De gedocumenteerde productie rate-limit-laag bestaat niet**
   - `src/lib/rate-limit.ts:3` verwijst naar nginx `limit_req` — nergens in
     `deploy/` aanwezig (alleen `limit_conn` op de TCP-stream, `gps-tcp-stream.conf:35,46`).
   - **Geen enkele limiter** op `/api/ingest` (beide paden), `/api/geocode`
     (provider-misbruik), `POST /api/gps`.

5. **Enroll-limiter telt alleen failures** — `enroll/route.ts:40-52`: `record()`
   alleen bij foute key / niet-eigenaar → geslaagde enrolment is onbeperkt.

6. **Legacy-ingest idempotentie kapot + cross-tenant `event_id`-DoS**
   - `ingest/route.ts:225-236` dedupe't op `ingestSource.eventId`; die is
     globaal uniek (`schema.prisma:168`) en wordt **elk punt overschreven**
     (`:257,270`) → oud event opnieuw sturen maakt een duplicaat.
   - Omgekeerd: `event_id` claimen op eigen bron → slachtoffer krijgt P2002
     verwerkt als generieke 500 (`:261-272, 329-334`) → cross-tenant ingest-denial.
   - Check-then-upsert niet transactioneel (race bij gelijktijdige aanmaak).

7. **Voorspelbare source-name squatting** — `ingest/route.ts:240-246`: identiteit
   van het legacy-pad is de vrije-formaat `name`; vooraf `truck-1` claimen = 403-DoS.

8. **Teltonika: stale/verloren writes en posities-race**
   - `teltonika/route.ts:184-191` update `lastFixAt/lastLat/lastLon/lastRecord`
     **vóór** de insert; insert-fout (non-P2002) → positie wel bijgewerkt, record niet.
   - Read-modify-write race (`:133-136` → `:240-251`) → gelijktijdige frames
     kunnen `lastLat/lastFixAt` regressen; `lastRecordCount` is wél atomisch (`:237-239`).
   - Zelfde klasse op `totalDistanceKm` (`ingest/route.ts:298-310, 104-137`).
   - Auto-registratie-limiter check-then-act (`teltonika/route.ts:103,117`).

9. **`verify` na `revoke` vermaakt de hardware permanent**
   - `verify/route.ts:44-47` reanimeert alleen `status != revoked` en wist
     `revokedAt` niet; `revoke` trekt alles in (`revoke/route.ts:42-45`) →
     bron toont `verified` maar ingest blijft 403 "Device ingetrokken" geven
     (`teltonika/route.ts:108-110`, `tracker-identity.ts:123`).
   - Asymmetrisch t.o.v. de device-row-tak die `revokedAt` wél wist (`verify/route.ts:24-27`).

10. **Handmatig aangemaakte trackers slaan admin-pairing over**
    - `schema.prisma:207` `verificationStatus @default("verified")`;
      `trackers/route.ts:287-297` overrodit niet → elke `POST /api/trackers`
      levert direct een `verified` tracker.
    - `vehicleId` in `trackerCreateSchema` (`:15-23`) wordt geaccepteerd maar
      **stilzwijgend genegeerd**.

11. **`/api/gps` alleen proxy-auth + onbegrensd** — `gps/route.ts:11-26`: geen
    handler-level `requireAuth`; `POST` slaat onbeperkt JSON in module-geheugen op;
    `GET` geeft het laatste record aan elke ingelogde gebruiker zonder tenancy.
    Debug-endpoint → `requireAuth` + payload-schema, of verwijderen.

12. **`gps-server-config` auth-niveau + config/docs-drift**
    - `gps-server-config/route.ts:13` gebruikt `requireAuth` i.p.v. `requireAdmin`
      terwijl de comment "beheerdersinformatie" zegt (`:4`). Geen secrets
      lekken (`:30-42`); TLS key/cert alleen op bestaan getest (`:18`) — goed.
    - Leest `GPS_PUBLIC_HOST/PORT/PROTOCOL` (`:16-28`) die `.env.example:27-28`
      "niet door code gelezen" noemt en die in `.env` ontbreken → endpoint
      meldt hier `configured:false`.

### A3 — Laag

13. **Zod-gaten** — `validation.ts:4-7` geen `max` op `identifier`/`password`;
    `:26-28` `event_id`/`event_id_alt`/`source` onbegrensd (voedt #6);
    `ingest/sources/[name]/route.ts:87` `Math.max(10, Number(bad))` → `NaN` →
    `take: NaN` → 500 bij `?limit=abc`; `teltonika/route.ts:32-35` `io`-array
    onbegrensd met `z.unknown()` (500 records/frame, alleen nginx 16 m begrenzing);
    `trackers/route.ts:110` `q` onbegrensd vóór 11-clause search;
    `config.ts:5-10` `Number(env)` zonder validatie → `NaN`-drempels breken
    stille statusberekening; `config.ts` komt via `tracking-state.ts` in de
    client-bundle (geen secrets, wel drempel-divergentie client/server).
14. **Timing-gebaseerde user-enumeratie bij login** — `login/route.ts:45-48`:
    `bcrypt.compare` overgeslagen voor onbekende identifiers (body uniform, tijd niet).
15. **Rate-limiter geheugengroei** — `rate-limit.ts:36-38` wist alleen verlopen
    buckets, pas ná 10 000; mét #1 kan een aanvaller onbeperkt live buckets maken.
    In-memory → per-instance, reset bij herstart (gedocumenteerd).
16. **Sessie-quirks** — `auth-session.ts:25-28` `deleteMany` + `create` tegen
    `Session.userId @unique` (`schema.prisma:128`) kan P2002 → 500 bij
    gelijktijdige logins; `lastHeartbeatAt` (`:129`) nergens geschreven (dode veld);
    geen idle-timeout buiten vaste 12 h; single-session is bewust maar logt
    andere toestellen stilzwijgend uit.
17. **Autorisatie-nits** — "Beheerders-metadata" schrijfbaar door non-admin
    eigenaren (`trackers/[id]/route.ts:28-35, 311-314`); `vehicleId` + `displayName`
    samen → vroege return gooit `displayName` stil weg (`:272-283`);
    device→vehicle lookup filtert `deletedAt` niet (`:222-226`).
18. **Client-gekozen correlation-id in logs** — `logger.ts:29-31` vertrouwt
    `X-Request-Id` (JSON-gecodeerd, dus geen newline-injectie; wel onbegrenzd).

### Secrets — schoon ✅

- `config.ts` bevat geen secrets; `.env` niet getrackt (`.gitignore:41-42`);
  `next.config.ts` geen `env:`-blok; `TELTONIKA_INGEST_KEY` fail-closed
  (`teltonika/route.ts:74-79`), nooit `NEXT_PUBLIC_*`; API-keys SHA-256 + prefix,
  rauw één keer getoond (`keys/route.ts:60-71`), hash nooit in responses;
  geen route logt keys/cookies.
- ⚠️ **Opruimen:** `.env` bevat nog `AUTH_SECRET`, `AUTH_TRUST_HOST`,
  `ADMIN_BUILD_API_KEY` die `.env.example:93-97` als verwijderd/ongebruikt
  aanmerkt (alleen aanwezigheid/lengte gecontroleerd, geen waarden gelezen).
  `GPS_PUBLIC_*` ontbreken in `.env` terwijl het nieuwe endpoint ze leest.

### Rate-limit-dekking

| Route | Limiter | Let op |
|---|---|---|
| `POST /api/auth/login` | ✅ 5/identifier + 20/IP, 15 min | IP spoofbaar (#1) |
| `POST /api/trackers/enroll` | ⚠️ 30/IP/uur | telt alleen failures (#5), spoofbaar |
| `POST /api/ingest/teltonika` | ⚠️ 20 nieuwe IMEIs/uur | bestaande devices onbeperkt, race (#8) |
| `POST /api/ingest` (2 paden) | ❌ geen | (#4) |
| `GET /api/geocode` | ❌ geen | upstream-kosten |
| `POST /api/gps` | ❌ geen | onbegrensd geheugen (#11) |
| overige routes | ❌ geen | sessie-gated; nginx `limit_req`-laag bestaat niet (#4) |

---

## B. GPS-pipeline & frontend

### B1 — P0: dataverlies / productiebreuk

1. **Eén kapot record verwerpt het hele AVL-frame → permanente ACK-0 retry-loop**
   (regressie in de **niet-gecommitte** diff; oud code sloeg het slechte record
   over en ACK-de de rest — diff zette `break` → `return {ok:false}`)
   - `teltonika/server.mjs:190` — `timestamp: ts === 0 ? null : new Date(ts).toISOString()`;
     `readBigUInt64BE` (`:176`) kan tot 1.8e19; `new Date(1e16).toISOString()`
     **gooit `RangeError: Invalid time value`** (geverifieerd; bereik is ±8.64e15).
   - Throw → `:231-234` `return {ok:false}` → `:303-306` `invalid:true` →
     `:526` ACK 0 voor het **hele batch** → device stuurt eindeloos opnieuw →
     na 3 frames `:529-535` `socket.destroy()` → reconnect/kill-cyclus.
     Alle N records gaan verloren, niet alleen het slechte.
   - `:238-240` `if (offset !== limit) return {ok:false}`: één strooibyte verwerpt
     het frame eveneens; `:221-223` trailer-telling idem.
2. **`/api/ingest/teltonika` verwerpt i.p.v. clampen → HTTP 400 voor het batch → ACK 0**
   - zod: `latitude/longitude .min(-90).max(90)` (`route.ts:23-24`) vs
     `server.mjs:178-179` `readInt32BE/1e7` = ±214.7 zonder check;
     `speedMps .max(2000)` (`:27`) vs `server.mjs:265` `speed/3.6` tot 18 204 m/s
     (`65535/3.6`, geverifieerd); `records .max(500)` (`:41`) vs
     `MAX_PAYLOAD_BYTES = 262_144` ≈ 8 000 records (`server.mjs:59`).
   - `server.mjs:281-285` `!res.ok → 0`; `invalid:false` in dit pad (`:330`) →
     **geen disconnect, geen `badFrames`-teller, eindeloos resenden, nooit data opgeslagen.**
   - Zelfde klasse: IMEI-lengte — `server.mjs:419,428` accepteert 6–20 cijfers,
     `route.ts:39` eist `min(10)` → 6–9-cijferige IMEI permanent 400.
3. **Revoked/deleted device → connect/ACK-0/close-churn**
   - `tracker-identity.ts:122-123` → 403 (`route.ts:105-110`) → `server.mjs:275-280`
     `-1` → `:516-522` ACK 0 + `socket.end()` per frame; geen back-off/rate-limit
     op TCP-niveau → eindeloze log- en handshake-churn.

### B2 — P1: correctheid

4. **`outside_hours` kan nooit vuren — dode code**
   - `engine.ts:242-244` slaat de regel over als het **buiten** het schema valt;
     `:299-310` rekent `inSchedule = matchesSchedule(...)` → daar altijd `true`
     → `!inSchedule && …` nooit waar. Zonder tijdsvenster geeft `matchesSchedule`
     `true` (`:77`) → ook nooit. **Geen enkele configuratie waarin `outside_hours` triggert.**
   - `engine.ts:152-164` negeert `cond.operator` voor `hour_of_day` volledig →
     UI-optie "Buiten uren" (`rules/page.tsx:54`) gedraagt zich als "Tussen uren".
5. **Truthiness-bugs op waarde `0`** — `engine.ts:153` `!cond.value1` → een
   uurreeks die om **00:00** begint matcht nooit; `:167` idem → **zondag (0) nooit**.
6. **Geofence enter/exit niet geïmplementeerd**
   - `engine.ts:284-297`: geofence alleen bij `conditions.length === 0 &&
     thresholdValue == null`, en dan als "binnen = overtreding"; een regel met
     én voorwaarde én geofence (bv ">50 km/h in zone X") gebruikt de geofence **nooit**.
   - Geen vorige binnen/buiten-toestand opgeslagen → geen edge-detectie →
     `enters_geofence`/`leaves_geofence` (toegestaan door `api/rules/route.ts:10`)
     vallen door de switch (`engine.ts:120-203`, `default :201-202`) → altijd
     `{met:false}` → dergelijke regels vuren stilzwijgend nooit. Idem
     `outside_days`, `eq`, `neq`.
   - `pointInPolygon` wél correct (coördinaten consequent `[lat,lon]`;
     engine destructureert `[yi,xi]` `:104-105`).
7. **Event/notificatie-spam + events nooit auto-resolved**
   - `events.ts:11` 5-min cooldown, maar de update (`:53-62`) verlengt
     `startTime` niet → overtreding >5 min = **nieuw Event + melding aan elke
     admin elke 5 minuten, voor altijd** (`:67-88, 173-205`).
   - `processStaleEvents` geëxporteerd maar **nergens aangeroepen**
     (`CODEBASE_GUIDE.md:166,308,571`); en `events.ts:224` filtert
     `endTime: { lt: … }` wat nooit matcht met `endTime: null` → die blijven `new`.
   - `handleViolation` `findFirst` → `create` zonder transactie (`:38-80`) →
     dubbel-create bij gelijktijdige ingest.
8. **Devices-page polling: stale overwrite + paginering-reset**
   - `devices/page.tsx:176-179`: 30 s-interval roept `load(0)` → `:158`
     `setTrackers(offset===0 ? … : append)` → gooit ingepagineerde rijen stil
     weg en rendert pagina 1 opnieuw.
   - `:149-153` geen `AbortController`/sequence-guard; `load`-identiteit verandert
     bij filter/debounce (`:168,171-173`) → trage oude respons kan het nieuwe
     filterresultaat overschrijven; gelijktijdig `load(0)` + `load(50)` →
     dubbele rijen via de append-tak.
9. **`/api/trackers`-paginering kapot bij `connection`-filter**
   - `trackers/route.ts:166,176` haalt slechts de eerste `limit+offset` rijen op;
     `:231-239` `.filter(connection).slice(offset, offset+limit)` filtert op dat
     afgekapte venster; `:248` `hasMore` gebruikt het **ongefilterde** `total`
     → met filter levert pagina 2+ leeg op terwijl `hasMore:true` blijft
     (devices-page toont "Geen trackers"/oneindig "load more"); matchende rijen
     voorbij `limit+offset` zijn onbereikbaar.

### B3 — P2: schema / polling / identiteit

- **Ontbrekende indexes** — `IngestSource` (`schema.prisma:158-246`) heeft geen
  index voor `ORDER BY receivedAt DESC` / `createdAt DESC` + `deletedAt = null`
  (30 s-poll `trackers/route.ts:165`, 10 s-poll `vehicles/route.ts:73`,
  `overview/route.ts:20`). Advies: `@@index([deletedAt, receivedAt])` en
  `@@index([deletedAt, createdAt])`.
  - ✅ `IngestPoint` goed gedekt (`[sourceId, sampledAt]`, `[deviceId, sampledAt]`,
    `[receivedAt]`, `@@unique([deviceId, recordHash])` — matcht retention,
    evidence- en history-queries); ✅ `Event`, `Task`, `JobRun.slotKey` gedekt.
  - ⚠️ `IngestSource.eventId String? @unique` (`:168`): een voertuig kan hoogstens
    ooit één Event hebben — schema-geur.
- **N+1 op elk AVL-frame** — `ingest/teltonika/route.ts:318` roept
  `processIngest(vehicle)` zonder vooraf geladen rules → `events.ts:21` →
  `loadActiveRules()` (`engine.ts:55-60`) = findMany met 2 includes **per frame**;
  daarna per geschonden regel `events.ts:38` + `:53/:67` + `:115` + `:181` + `:195`
  sequentiële awaits in een loop (`:24-26`). `processStaleEvents` (`:228-248`)
  classic N+1 (nu dode code). `/api/vehicles`, `/api/trackers`, `/api/overview`
  géén N+1 ✅. ⚠️ `include: { devices: { take: 1 } }` zonder `orderBy`
  (`vehicles/route.ts`, `trackers/route.ts`) → willekeurig device bij >1.
- **`tracker-identity.ts:147` `gpsDevice.create` geen P2002-handling** — twee
  gelijktijdige eerste frames voor dezelfde IMEI → één throw → 500 → ACK 0;
  ook `autoRegLimiter.record` (`route.ts:117`) twee keer → budget twee keer.
- **Onbegrensd `devices`-Map** in de listener (`server.mjs:63`, vult `:432-439`)
  — nooit geëvict; elke handshake met een willekeurige 6–20-cijferige IMEI maakt
  een permanente entry → trage memory-DoS (DB-writes wél begrensd 20/u).
  `recent` wél begrensd (`:65`) ✅.
- **Stale tijdstempels worden "nu"** (`ingest/teltonika/route.ts:162-164`) →
  oude positie lijkt vers; `lastFixAt`/`lastRecord.timestamp` op server-tijd;
  `distance.ts:52-54` (negatieve `timeGapS`) → 0 afstand tot een record ná
  server-nu → **odometer kan stokken**.
- **`hasFix` sluit alleen exact `(0,0)` uit** (`route.ts:167`) — buiten-bereik
  maar niet-nul coordinaten komen op `GpsDevice.lastLat/lastLon` (`:186-191`)
  → boog marker op de kaart; `vehicles/route.ts:88` `hasFix = v.latitude != null
  || device?.lastLat != null` is een OR (vorige fix telt nog mee).
- **Contractverschil `/api/vehicles` vs `/api/ingest/sources`** — `sources/route.ts:40-43`
  geeft `speedKmh = null` als niet-vers (SPEED-CONTRACT), `vehicles/route.ts`
  altijd raw → `map-data.ts:41` kan stale speed als live renderen.
- **`computeSignalStatus`-volgorde** (`tracking-state.ts:97-102`): `no_fix`
  vóór de fresh/stale-splitsing → verse zonder fix toont "Geen GPS-fix" i.p.v.
  "Recent"; 800 s oud zonder fix toont "Geen GPS-fix" i.p.v. "Verouderd signaal".
- **Jobs-runner: geen reaper** — crash tussen `jobRun.create` (`jobs/runner.ts:68`)
  en statusupdate (`:85/:102`) laat een permanente `running`-rij achter wiens
  unieke `slotKey` (`schema.prisma:705`) de slot **voor altijd blokkeert**.
  Ook: catch-up (`schedule.ts:74-83`) + `runDeadlineCheck(now)` (`runner.ts:84`)
  kan dezelfde check tot 15× met hetzelfde `now` draaien na downtime (idempotent,
  maar `JobRun`-rijen en samenvattingen tellen op).
- **`retention.ts:53-57,65-72`** — `findMany` zonder `orderBy`; beëindiging op
  `count === 0`/`rows.length < BATCH_SIZE`; `take` zonder `orderBy` niet
  gegarandeerd door Prisma/Postgres → werkt maar niet-deterministisch.

### B4 — P3 / diff-notities

15. **`teltonika/selftest.mjs` geen timeout** (`:87-135`) — hangt eeuwig als de
    server niet antwoordt; alleen happy path (codec 8, 8E, één real chunk).
    **Geen** nieuw diff-gedrag gedekt: CRC-mismatch-drop, implausible `dataLength`,
    unsupported-codec reset, 3-bad-frames close, connectie-limit, handshake-/partial-frame-timeout,
    401/403-weigering, leading-CRC auto-detect.
16. **Leading-CRC maldetectie** (`server.mjs:472-485`): als een device wél de
    4-byte leading-CRC stuurt en die CRC's eerste byte toevallig `0x08`/`0x8E`
    is (p ≈ 2/256) → `leadingCrc` verkeerd als `0` gedetecteerd → CRC over
    verkeerde bytes → frame drop → 3× → verbinding vernietigd. (Oude code
    had dezelfde detectie maar verwerkte tóch — dit is een nieuw faalpatroon.)
17. **IMEIs in cleartext gelogd** op `info` (`server.mjs:431,444,517…`) terwijl
    de header (`:67`) "nooit … IMEI-hashes loggen" claimt.
18. **`recent`/`devices` bijgewerkt vóór `forwardToWeb`** (`:309-326` vs `:328`)
    → statuspagina toont records die nooit persisteerden (ACK 0 / HTTP-fout).
19. **Partial-frame timer niet gezet bij vroege returns** (`:409,424,468,484,521,535`
    slaan `armPartialTimer()` `:538` over) — alleen bereikbaar bij een chunk die
    na `close` voltooit → één verdwaalde timer met spurious "incomplete frame
    timeout". Onschuldig.
20. **Auth-nits** — `requireTrackerAccess` doet nu eerst `IngestSource`-lookup en
    valt terug op `GpsDevice` (`api-helpers.ts`) — correct en IDOR-safe, 2 queries
    bij device-id (prima).
21. **Goede wijzigingen om te behouden** (geverifieerd in de diff): per-socket
    serialisatiewachtrij (`server.mjs:543-550`), socket-identity
    `unregisterConnection` (`:99-105`, fix voor nginx-stream dubbel-verbinding-bug),
    loopback-only statusserver met runtime-check (`:607-622`), `writeSafe`
    (`:339-341`), `MAX_CONCURRENT_CONNECTIONS` (`:355-361`), atomische
    `lastRecordCount` (`ingest/teltonika/route.ts:249`), 0/0 no-fix-guard,
    `toMapVehicles` stabiele `observedAt`-fallback (`map-data.ts:44-46`),
    `use-map-data` cleanup + sequence-guard (geen leaks, `:44-65`).
    Verder: geen TODO/FIXME in `src/`, één `console.log`
    (`jobs/runner.ts:97`, geïntentioneerd), `/api/overview` is na de
    dashboard-rewrite **dode code** (niemand roept hem aan), geen websockets
    (alles pollt).

---

## Voorgestelde volgorde (nog niet uitgevoerd)

| # | Fix | Impact |
|---|---|---|
| 1 | Hele-frame-reject stoppen: timestamp sanitizen, slechte records skippen + tellen, zod **clamp** lat/speed/records, IMEI 6–20 uitlijnen | verwijdert alle permanente ACK-0-loops (dataverlies) |
| 2 | XFF rate-limit bypass (`x-real-ip`/laatste hop) in login + enroll | herstelt brute-force-bescherming |
| 3 | Ownership-checks op `vehicleId` (trackers/devices) + null-owner-guards in ingest/enroll | sluit IDOR/tenancy-gaten |
| 4 | Regels-engine: `outside_hours`, `0`-truthiness, geofence enter/exit (of operators verwijderen) | alerts werken daadwerkelijk |
| 5 | Event-cooldown verlengen + `processStaleEvents` aansluiten; `verify`/`revoke` `revokedAt`-asymmetrie | stopt meldingsspam, ontdooit hardware |
| 6 | Indexes + devices-page abort/sequence-guard + trackers-filterpaginering | performance & UI-correctheid |
| 7 | Opruimen: dode log-bestanden in root, `.env`-dode keys, `/api/overview`, docs-drift (`.env.example` `GPS_PUBLIC_*`) | hygiëne |

Bij elke batch: `npm run typecheck` + `npm run lint` draaien; voor wijzigingen
in `teltonika/server.mjs` daarnaast `node teltonika/selftest.mjs`.
