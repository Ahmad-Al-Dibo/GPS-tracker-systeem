# Systeemcheck-rapport — volledige testronde 2026-12-18

**Uitvoerder:** AI-agent (OpenCode) · **Opdracht:** het volledige systeem
checken — database, inloggen/uitloggen, kenteken, auto/persoon-koppelingen,
trackers (app + hardware) — en alles documenteren in gewone taal.

> **Interactieve versie:** [`docs/reports/testrapport-2026-12-18.html`](../reports/testrapport-2026-12-18.html)
> — open dit bestand in een browser: filter op geslaagd/openstaand, klik
> secties open, en lees per test wat hij in gewone taal doet.

## Uitslag in één regel

**30/30 testscripts geslaagd · 500+ individuele controles · 0 fouten in
lint/typecheck/build · 420/420 records onder load.**

> **Update 18-12 (avond):** features **4.12 Meldingen-inbox 2.0**, **4.1
> Voertuig-statussen** en **4.2 Onderhoudstrackers** opgeleverd — inmiddels
> **32 testscripts** (30 + `test:vehicle-status` 15/15 + `test:maintenance`
> 34/34), allemaal groen op `documentations-and-planning`. Zie `STATUS.md`
> taak 21.

> **Update 21-12:** taak 21 **afgerond — alle 14 features** uit het
> logica-rapport §4 opgeleverd (4.13 Kenteken/RDW + 4.14 APK-dagcheck als
> laatste). Inmiddels **43 testscripts**, waarvan de volledige regressieserie
> van 24 backend-scripts **24/24 groen** is (18-12-rapport blijft de meting
> van die datum; actuele stand in `STATUS.md`).

## Omgeving

| Onderdeel | Waarde |
|---|---|
| Server | `npm run build` + `npm start` (Next.js 16.4.5, poort 3000) |
| Database | PostgreSQL `gps_tracking`, alle 9 migraties + seed |
| TCP-listener | `teltonika/server.mjs` op 127.0.0.1:5027 (FMC920-ingang) |
| Browser-tests | Playwright Chromium (headless) |
| Datum | 2026-12-18 |

## Wat is getest — in gewone taal

### 1. Systeem & database ✅
De app kan praten met de database (SELECT 1, tabellen leesbaar), ESLint en
TypeScript melden 0 fouten en de productiebuild slaagt.

### 2. Inloggen, uitloggen & sessies ✅
- **Inloggen** met admin werkt; `/api/me` geeft de juiste gebruiker terug.
- **Uitloggen** maakt de sessie direct ongeldig (daarna 401).
- **Sessiebeheer**: max 5 sessies per gebruiker, inactieve sessies verlopen na
  7 dagen, actieve gebruikers blijven via cookie-verlenging ingelogd (11 checks).
- **Twee-factor**: QR-setup, TOTP-login, backup-codes (eenmalig bruikbaar)
  en brute-force-blokkade na 5 mislukte pogingen (alle checks).
- **Cross-user autorisatie (37 checks)**: gebruiker B kan nergens bij de
  voertuigen, apparaten, routes en locaties van gebruiker A — inclusief de
  eerder gevonden en gerepareerde lekken (IDOR-delete, tenancy-lekken).

### 3. Voertuigen & kenteken ✅ + 1 open punt
- Voertuig **toevoegen met kenteken** (NL-XXXXXX), ophalen toont het kenteken,
  bewerken werkt — allemaal geslaagd.
- **Kenteken → gegevens ophalen bij de RDW: nog niet gebouwd.** Dit is
  feature **4.13** uit de goedgekeurde planning (knop "Gegevens ophalen bij
  kenteken" met de publieke RDW Open Data-API voor merk/type/APK-datum).
- **Nieuw gevonden en gefikst vandaag:** een niet-UUID in de voertuig-URL
  (zoals een kenteken) gaf een *lege HTTP 500*; nu een nette 404
  (`requireUuid`-guard in `/api/vehicles/[id]`).
- Prullenbak (72 checks) en de gesimuleerde hardware-flow via TCP ✅.

### 4. Personen & koppelingen ✅
- Persoon toevoegen en ophalen ✅
- **Persoon ↔ auto koppelen**: na koppelen verschijnt de persoon op de
  auto-pagina én de auto op de persoon-pagina (beide kanten) ✅
- Dubbele koppeling wordt geweigerd (409); ontkoppelen werkt en is beide
  kanten zichtbaar ✅

### 5. Trackers ✅ (echte hardware wacht)
- **Via de mobiele app:** API-key → enrolment → trackerKey → GPS-punt →
  zichtbaar in de trackerlijst (als "unverified", wacht op pairing) ✅
- **Via hardware:** IMEI sturen → automatisch "pending" apparaat zonder
  fictief voertuig → koppelen aan een auto (pairing) → zichtbaar in
  voertuig-detail ✅
- Tracker-scenario's (35 checks), trackers-UI, TCP-protocol (30 checks),
  idempotentie/dedupe ✅
- ⏳ **Echte Teltonika FMC920:** niet getest — apparaat staat in de garage.
  Zodra het beschikbaar is: aanzetten, aan netwerk koppelen, en de keten
  apparaat → server → kaart met echte data doorlopen (de gesimuleerde variant
  van exact die keten slaagt al).
- ⏳ **Echte telefoon met de APK:** wacht op jou — zeg wanneer je telefoon
  klaar is, dan plannen we de installatietest (APK downloaden →
  enrolment → GPS delen).

### 6. Kaart, regels, meldingen & taken ✅
Live-kaart met geofences en KPI's, regels-engine (actieve vensters/dagen),
locatievalidatie-taken, SSE-stream (zonder owner-lek), background-jobs
(deadline-meldingen, 28 checks), developer-pagina — allemaal groen.

### 7. Locaties, uploads, rapporten & interface ✅
CSV-import met duplicaat-herkenning (59 checks), uploads >10 MB geweigerd
(13), geschiedenis-weergaven (10), retentie-opruiming (6), selectie-logica (4),
modals/mobiele drawer/dev-console — allemaal groen.

### 8. Prestaties onder belasting ✅
- 70 gelijktijdige TCP-verbindingen + reconnect + replay: alle ACK's ✅
- 10-secondenprofiel: 70 apparaten × 6 rondes = **420/420 records** in ~56 s,
  server bleef gezond (`status: ok`) ✅

## Testscripts-overzicht (30/30)

| Categorie | Scripts |
|---|---|
| Systeem/flows | `test:flows` (nieuw, 28 checks + 1 info), `test:e2e` |
| Auth | `test:session`, `test:2fa`, `test:authz` (37), `test:selection` |
| Regelwerk | `test:rules`, `test:task-validation`, `test:jobs` |
| Meldingen | `test:notifications` (nieuw, 39 checks — inbox 2.0, dedupe, voorkeuren) |
| Prullenbak/entiteiten | `test:trash` (72), `test:locations` (59) |
| Ingest/trackers | `test:trackers` (35), `test:dedupe`, `test:ingest`, `test:ingest-edge`, `test:teltonika`, `test:tcp-protocol` (30) |
| Interface (Playwright) | `test:map`, `test:mobile`, `test:modals`, `test:trackers-ui`, `test:dev-console` |
| Overig | `test:uploads` (13), `test:history` (10), `test:stream` (7), `test:retention`, `test:dev` |
| Load | `test:tcp-load` (70 sessies), `test:load` (420/420) |

Alle scripts hebben nu een `npm run test:*`-entry (T4) en er is een minimale
CI-workflow (`.github/workflows/ci.yml`: lint, typecheck, prisma validate,
TCP-protocoltest).

## Bevindingen van deze ronde

1. **Gefikst — lege 500 op niet-UUID voertuig-IDs** (`requireUuid`-guard in
   `/api/vehicles/[id]` + restore). Ooit een P3 uit de audit-classificatie;
   nu bevestigd en gedekt door `test:flows`.
2. **Bevestigd — RDW-kentekenlookup bestaat nog niet** (feature 4.13,
   gepland). Het opslaan/opvragen van kentekens werkt wél.
3. **Nieuwe test** `test:flows` legt de door jou gevraagde flows vast
   (DB → auth → voertuig+kenteken → persoon → koppelingen → app-tracker →
   hardware-tracker → uitloggen) en ruimt zijn eigen fixtures op.

## Openstaand (wacht op jou)

| Wat | Wanneer |
|---|---|
| Echte FMC920 testen | Apparaat uit de garage → zeg het, dan starten we de ketentest |
| APK op echte telefoon | Jij belt/bericht wanneer je telefoon klaar is; ik lever de stappen |
| RDW-kentekenlookup (4.13) | Onderdeel feature-uitrol (taak 21) |
