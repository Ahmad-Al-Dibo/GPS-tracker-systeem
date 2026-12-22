# Testrun-rapport — volledige test-suite (2026-12-17)

> **Opgevolgd door:** [`2026-12-18-systeemcheck-rapport.md`](2026-12-18-systeemcheck-rapport.md)
> (30/30 scripts incl. nieuw `test:flows` en `test:notifications`, interactieve
> HTML-versie in `docs/reports/`). Dit rapport blijft geldig als nulmeting van
> 17-12.

**Uitvoerder:** AI-agent (OpenCode) · **Doel:** het project runnen en de volledige
test-suite draaien, inclusief het herstellen van test-drift.

## Omgeving

- Windows-lokale ontwikkelomgeving, Node v22.14.0, Next.js 16.4.5
- PostgreSQL `gps_tracking` aangemaakt + `prisma migrate deploy` (alle 9
  migraties) + `npm run db:seed` (admin aangemaakt)
- Server: `npm run build` + `npm start` op `http://localhost:3000`
- TCP-listener: `teltonika/server.mjs` op 127.0.0.1:5027 (+ status op 8787)
- Playwright Chromium geïnstalleerd (`npx playwright install chromium`)

## Resultaten — alle checks geslaagd

### Statisch

| Check | Resultaat |
|---|---|
| `npm run lint` (ESLint) | ✅ 0 fouten |
| `npm run typecheck` (tsc --noEmit) | ✅ 0 fouten |
| `npm run build` (productiebuild) | ✅ geslaagd |

### Test-suite (npm-scripts)

| Test | Resultaat | Opmerking |
|---|---|---|
| `test:e2e` (API) | ✅ 11/11 | |
| `test:session` | ✅ 11 checks | |
| `test:rules` | ✅ 10 checks | |
| `test:task-validation` | ✅ 10 checks | |
| `test:trash` | ✅ 72/72 | |
| `test:jobs` | ✅ 28/28 | |
| `test:locations` | ✅ 59/59 | |
| `test:trackers` | ✅ 35/35 | **gerepareerd** (test-drift, zie onder) |
| `test:trackers-ui` | ✅ 17 checks | **gerepareerd** (test-drift) |
| `test:2fa` | ✅ alle checks | |
| `test:modals` | ✅ alle checks | |
| `test:map` | ✅ alle smokes | |
| `test:mobile` | ✅ alle checks | |
| `test:dev-console` | ✅ alle checks | |

### Losse scripts (scripts/*.mjs)

| Test | Resultaat | Opmerking |
|---|---|---|
| `test-authz.mjs` | ✅ geslaagd | |
| `test-dedupe.mjs` | ✅ geslaagd | **gerepareerd** (fixture-koppeling) |
| `test-ingest.mjs` | ✅ geslaagd | |
| `test-ingest-edge.mjs` | ✅ 5/5 | **gerepareerd** (fixture-koppeling) |
| `test-stream.mjs` | ✅ 7/7 | |
| `test-uploads.mjs` | ✅ 13/13 | |
| `test-history.mjs` | ✅ 10/10 | |
| `test-retention.mjs` | ✅ 6/6 | moet met `npx tsx` (importeert .ts) |
| `test-dev.mjs` | ✅ 6/6 | |
| `test-tcp-protocol.mjs` | ✅ 29/29 | eigen stub, geen server nodig |
| `e2e-teltonika.mjs` | ✅ volledige keten | **gerepareerd** (CRC + configuratie) |
| `test-load-10s.mjs` | ✅ 5/5 | 70 apparaten, 420/420 ACK in 60,9s |

## Reparaties (test-drift en configuratie)

### 1. `scripts/test-trackers.mts` — oud auto-registratiemodel
De hardware-auto-registratie is bewust gewijzigd: een onbekende IMEI maakt
alleen een `GpsDevice` (status `pending`, **geen** fictief voertuig meer;
zie `src/lib/tracker-identity.ts`). De test asserte nog het oude
`IngestSource`-model. Bijgewerkt naar: apparaatrecord (`imei`, `pending`,
`deviceType`, positie op `lastLat/lastLon`, `lastSeenAt`, `vehicleId: null`),
zichtbaarheid via `/api/devices`, en uniekheid via `gpsDevice.count`.
Ook een vals-positieve check (`hwSource?.firstSeenAt !== null` slaagde bij
`null`) gemaakt tot een expliciete assertie.

### 2. `scripts/test-trackers-ui.mts` — selectors en afhankelijkheid van DB-state
- Kaarten zijn geen `<button class="group">` meer maar
  `<div role="button" class="group">` → selector `div.space-y-3 > div[role="button"]`
- Titel is `GPS-apparaten` (was `Trackers`)
- Handleiding-knop matchte 2 elementen (ook "Volledige installatiehandleiding")
  → specifieke `📘 Installatiehandleiding`-knop
- Wachten op async lijstladen (fetch `/api/trackers`) vóór tellen
- Maakt nu een **eigen fixture-tracker** (POST /api/trackers) en ruimt die op,
  zodat de test niet meer afhangt van ambient DB-state (verse DB = 0 trackers)

### 3. `scripts/test-dedupe.mjs` + `scripts/test-ingest-edge.mjs` — ongekoppeld apparaat
Dedupe (`recordHash`-constraint) geldt alleen bij het **opslaan** van punten,
en dat gebeurt alleen bij een aan een voertuig gekoppeld apparaat. Beide
tests gebruikten een IMEI die in een verse DB ongekoppeld blijft → alle
dedupe-asserties faalden. Nu: eigen fixture-voertuig aanmaken, apparaat
tijdelijk koppelen, en na afloop ontkoppelen + opruimen.

### 4. `scripts/e2e-teltonika.mjs` — verouderd CRC-algoritme
De test berekende CRC-16/CCITT (init `0xFFFF`, poly `0x1021`), maar
`teltonika/server.mjs` gebruikt — geverifieerd tegen echte FMC920-frames —
CRC-16/IBM (init `0x0000`, reflected `0xA001`). Elk frame werd daardoor als
corrupt gedropt (`crc mismatch, frame dropped`). Zelfde algoritme als
`test-tcp-protocol.mjs` toegepast.

### 5. Lokale configuratie: `WEB_INGEST_URL` ontbrak in `.env`
Zonder deze waarde draaide de TCP-listener in lokale modus: hij ACK'te
frames **zonder** de data naar de web-app door te sturen (onzichtbare
stilstand van de keten). Toegevoegd:
`WEB_INGEST_URL=http://127.0.0.1:3000/api/ingest/teltonika`
(`.env` is gitignored; dit is lokale dev-configuratie, geen repo-wijziging).

## Overige observaties

- `package.json#prisma` is gedeprecateerd in Prisma 6 (waarschuwing bij
  `prisma migrate`): toekomstige migratie naar `prisma.config.ts`.
- Tijdens de opzet is per abuis een eerste `migrate deploy` in de
  verkeerde database (`postgres`) terechtgekomen door een env-overriding in
  dezelfde shell-sessie; opgeruimd (`DROP SCHEMA public CASCADE` op de
  lege default-DB) en opnieuw uitgevoerd op `gps_tracking`.
- De losse tests zijn **niet** in `package.json`-scripts opgenomen
  (`test-dedupe`, `test-ingest-edge`, `test-tcp-protocol`, `e2e-teltonika`,
  `test-load-10s`, …); overwegen om ze toe te voegen voor CI-gebruik.
