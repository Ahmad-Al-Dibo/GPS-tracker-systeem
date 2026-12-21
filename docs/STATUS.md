# Projectstatus — taken & roadmap

**Laatste bijgewerkt:** 2026-12-21 — **taak 21 AFGEROND: alle 14 features** uit het logica-rapport §4 opgeleverd, als laatste **4.13 Kenteken/RDW-gegevens ophalen** (publieke RDW Open Data, geen key; merk/type/kleur/APK-datum/brandstof als *voorstel* in het formulier — nooit automatisch; `test:rdw` 19/19) en **4.14 APK-dagcheck** (job op instelbaar uur `apkCheckHour` in org-timezone, drempel `apkWarnDays`, melding info/warning met dag-dedupeKey + JobRun-dagslot; `test:apk-check` 22/22). **43 testscripts; volledige regressieserie 24/24 groen** (fix: `test:trips`-assertie tolerant gemaakt voor wagenpark-brede runs); rapporten bijgewerkt. Bekend en open: echte FMC920-hardwaretest (apparaat in garage) + telefoon/APK-test (wacht op gebruiker). Ochtend: **code-audit volledig afgewerkt**: P1 + 9×P2 + 22×P3 gefikst, alle 20 duplicaties D1–D20 geconsolideerd, test-drift T1–T5 afgehandeld + CI toegevoegd — zie taken 19/20; rapporten: `audits/2026-12-17-testrun-rapport.md`, `audits/2026-12-17-code-audit-duplicaties-en-fouten.md`, marktvergelijking (13 systemen), logica/features (40 + 14 voorstellen incl. 4.13 kenteken/RDW + 4.14 APK-dagcheck); branches `test/herstel-testdrift`, `audit/code-audit-2026-12-17`, `research/marktvergelijking`, `docs/logica-en-features`, `fix/audit-p1-p2`, `fix/audit-p3`, `refactor/duplicaties` — alle gemerged)
**Dit bestand is de enige bron van waarheid** voor wat gedaan/lopend/gepland/
geannuleerd is. Individuele documenten kunnen verouderde claims bevatten; bij
tegenstrijdigheid wint dit bestand.

Statussen: **DONE** (geverifieerd in code/productie) · **ACTIVE** (lopend) ·
**PLANNED** (relevant, niet gestart) · **CANCELED** (verouderd/vervangen) ·
**BLOCKED** (wacht op afhankelijkheid).

---

## LIVE — de productie draait

| Component | Status | Bewijs |
|---|---|---|
| GPS-keten FMC920 → TLS:5556 → nginx → server.mjs → DB → dashboard | **DONE** | live sinds 2026-11-20; echte records in `ingest_points` |
| Real-time posities (SSE, `/api/stream`) + polling-fallback | **DONE** | `test-stream.mjs` 7/7 |
| Unified tracker-model (hardware IMEI's + mobiele app, auto-registration, verify/revoke) | **DONE** | `test:trackers` (bijgewerkt model), `test-dedupe`, `test-ingest-edge` |
| Developer-pagina (`/app/dev`: metrics, API-fouten, serverlogs) | **DONE** | `test-dev.mjs` 6/6 |
| Uploads (voertuigfoto's, documenten, pasfoto's) | **DONE** | `test-uploads.mjs` 13/13; productie-uploadcyclus geverifieerd |
| Dashboard-KPI's + notificatie-bel + alerts-paginering | **DONE** | `test:map` ALLE SMOKES (laatst 2026-11-22) |
| Security-hardening (rate-limits, IDOR, timing-safe login, races, validatie) | **DONE** | nginx 429 geverifieerd; zie `audits/CODE-REVIEW-2026-11-19.md` |
| Backups (dagelijks, incl. uploads) + restore-drill | **DONE** | drill 2026-11-20: productie == hersteld |
| Deploy-pipeline (build → swap → verify op Netcup VPS) | **DONE** | deploy 16 (2026-11-22); tar-checklist + rollback-filosofie vastgelegd in `RUNBOOK-NETCUP.md` ("Update-deploy") |

## ACTIVE / PLANNED — huidige ontwikkelrichting

| # | Taak | Status | Notitie |
|---|---|---|---|
| 1 | Rules-engine-fixes: `outside_hours` dode code, 0-truthiness, geofence enter/exit | **ACTIVE** | functioneel gebrek, geen security; `audits/CODE-REVIEW` #9/P1 |
| 2 | Event-spam: cooldown verlengen + `processStaleEvents` aansluiten | **ACTIVE** | idem; `processStaleEvents` aangesloten op de jobs-runner (2026-12-17, B16); cooldown-verlenging resteert |
| 3 | Review #6: `event_id`-DoS + idempotentie (globale unieke constraint) | **PLANNED** | vraagt schema-wijziging |
| 4 | Review #7: source-name squatting | **PLANNED** | idem |
| 5 | Review #10: handmatige tracker wordt direct `verified` | **PLANNED** | semantiek-beslissing nodig |
| 6 | Plan 05: bronkeuze app/apparaat per voertuig | **PLANNED** | overlap met Plan 09 `sourceType` — herscopen vóór bouw |
| 7 | Plan 06: CSV batch-import apparaten | **PLANNED** | deels overbodig door auto-registration; waarde = batch-koppeling |
| 8 | History-datumkiezer + kaart-link bij events | **PLANNED** | Phase 4-rest |
| 9 | UX-consolidatie: `apiRequest` overal, gedeelde dialogs/toasts | **PLANNED** | Phase 4-rest |
| 10 | APK release-signing (nu debug) | **PLANNED** | |
| 11 | FMC920: uitgaande commando's / DOUT1 / codec-12 | **PLANNED** | audits/FMC920-GAP-1 |
| 12 | FMC920: live verbindingsstatus op de kaart (nu afgeleid van lastSeen) | **PLANNED** | GAP-5 |
| 13 | Codec 16-ondersteuning | **PLANNED** | parser dekt 8/8E |
| 14 | 2FA, volledige CSP, CI-pipeline | **PLANNED** | bewust uitgesteld (RP003) |
| 15 | Test-herstel: `test-trackers.mts` (oud IngestSource-model) + `test-trackers-ui.mts` (selectors) | **DONE** | 2026-12-17: alle test-drift hersteld (ook `test-dedupe`, `test-ingest-edge`, `e2e-teltonika` CRC); volledige suite groen — `audits/2026-12-17-testrun-rapport.md`, branch `test/herstel-testdrift` |
| 16 | RP002 financieel rapport (Word, eindtabel 10–80 apparaten) | **BLOCKED** | wacht op 3 aankoopbedragen van de klant |
| 17 | Kaart/geofences-UX: geofences-pagina → TrackingMap (zoekveld, knoppen, fullscreen, zoom); auto-icoon met GPS-heading-rotatie (FMC920 `lastHeading`); MapSizeGuard (map laadt soms niet); geofence-meldingen met eigen meldingstekst (betreden/verlaten, SMS vrij); menu-uitbreiding (Kaart, Geofences, Regels, Locaties, Taken, Alerts, Rapportages); `/app/history`-pagina verwijderd (functionaliteit zit in HistoryPanel op de kaart) | **DONE** | 2026-11-21; commits `22f9563`; deploy 10 op VPS, productie-verifieerd (kaart 200, geofences-API werkend) |
| 18 | Design "Industrial Dark" (fase A thema/shell + fase B KPI/bento/toasts) + dashboard zonder kaart/voertuigenlijst + ☰-drawer voertuigenlijst (mobiel) + sterrenhemel in layout + hydration/clipboard-fixes + kaart in standaardkleuren (voyager) | **DONE** | 2026-11-22; branch `feature/design-industrial-dark` (`ed430ae`…`72b886f` + dit); **nog niet gemerged/gedeployed** — wacht op akkoord |
| 19 | Code-audit 2026-12-17 verwerken: **P1-IDOR** (`DELETE`/restore `/api/vehicles/[id]` zonder eigenaarscontrole) + 9× P2 (overview-tenancy-lek, regels op verouderde data, rule-engine-operators, N+1 reports, …) + 22× P3 (B11–B32) | **DONE** | 2026-12-17: alle 32 fouten gefikst op branches `fix/audit-p1-p2` (12 commits) en `fix/audit-p3` (15 commits, incl. B22-besluit 015, B16-dode-code, B26-TTL-cache); volledige suite opnieuw groen; resterend: duplicaties D1–D20 + test-drift T2/T4 in `audits/2026-12-17-code-audit-duplicaties-en-fouten.md` |
| 20 | Duplicaties D1–D20 wegwerken (audit §2) + test-drift T1–T5 | **DONE** | 2026-12-18: D1–D20 allemaal klaar op `refactor/duplicaties` (26 commits); T1 (CRC) gefikst via D1, T2 (`confirm=true` + soft delete in tcp-load/load-10s; test-authz al eerder), T3 (kapotte tool weg via D19), T4 (14 npm-scripts + `.github/workflows/ci.yml`), T5 = B29 (versie bestaat wél) + ingest-guard bewust als hercontrole na async werk gehouden; bonus: tcp-load scenario A bijgewerkt naar Phase-2 auto-registratie |
| 21 | Feature-uitrol volgens logica-rapport §4 — goedgekeurd 2026-12-18, incl. **nieuw: 4.13 kenteken-gegevens ophalen (RDW)** en **4.14 dagelijkse APK-check op vast uur (auto voor auto, melding)**; voorgestelde volgorde 12→1→2→6→10→4→5→7→8→3→9→11 (+13/14 bij 1/2) | **AFGEROND** | 2026-12-21: **alle 14 features opgeleverd** — hoofdvolgorde (4.12, 4.1, 4.2, 4.6, 4.10, 4.4, 4.5, 4.7, 4.8, 4.3, 4.9, 4.11) + **4.13 Kenteken/RDW** (`src/lib/rdw.ts`, `GET /api/vehicles/rdw`, velden `apkExpiresAt`+`fuelType`, knop "Gegevens ophalen bij kenteken" — voorstel, nooit automatisch; `test:rdw` 19/19 met echte RDW-call) + **4.14 APK-dagcheck** (`src/lib/jobs/apk-check.ts` op `apkCheckHour` in org-timezone, drempel `apkWarnDays`, melding info/warning met dag-dedupeKey, JobRun-dagslot via jobs-slot; settings-UI; `test:apk-check` 22/22). **72 commits, 43 testscripts — volledige serie 24/24 groen.** Bekende uitgesteld: FMC920-hardwaretest + app/telefoontest (wachten op gebruiker) | `planning/2026-12-17-logica-analyse-en-feature-voorstellen.md` §4 |

## DONE — voltooide fase-plannen (verplaatst naar `planning/finished/`)

| Plan | Onderwerp | Afgerond |
|---|---|---|
| 03 | Accounts, home, dashboard, locatiebeheer | 2026-10 |
| 04 | FMC920 codec-8E parse-bug | 2026-11-14 |
| 07 | Live locatie-updates (SSE `/api/stream`, coalescing 1/s, polling-fallback, "X geleden") | 2026-11-22 |
| 08 | Phase 1 codebase-audit + cleanup (security, map-refactor) | 2026-11-14 |
| 09 | Phase 2 unified trackers (auto-registration, mobiele app) | 2026-11-15 |

## CANCELED — behoort bij verouderde architectuur (`planning/geannuleerd/`, `archive/`)

| Item | Reden |
|---|---|
| Plan 02 (MVP v3 ontwerp: organizations, owner/dispatcher/worker, 5-dim status) | **Nooit gebouwd** — schema heeft `Role = user\|admin`; opgevolgd door Plan 03/09-architectuur. Was onterecht "afgerond" gestempeld. |
| MVP v1-plan (PostGIS, Auth.js, tracking_sessions, /api/v1) | Vervangen door huidige stack (Prisma + eigen DB-sessies + /api) |
| MVP v2 (heartbeat, location_shares, 4-status model) | Vervangen; `lastHeartbeatAt` is een dood veld |
| Python-listener + FastAPI (`archive/PYTHON-listener/`) | Experiment; productiepad = `teltonika/server.mjs` |
| Pinggy/bore-tunnels (`archive/fmc920-pinggy-tcp.md`, RP001) | Vervangen door nginx-stream op VPS |
| front-end-mockup (`archive/front-end-mockup/`) | Vervangen door de Next.js-app |
| agent-commando.md (computeWorkerStatus, location_shares-conventies) | Beschreef MVP v2-wereld; overleden |
| Hetzner/Ubuntu provisioning (`archive/VPS-PROVISIONING-CHECKLIST.md`) | Netcup/Debian = de echte server (`deploy/RUNBOOK-NETCUP.md`) |
| Open registratie, /setup-pagina, QR-flow | Bewust teruggedraaid (publieke registratie uit) |

## Historisch — bewaard als bewijs/achtergrond

| Document | Waarde |
|---|---|
| `audits/FMC920-COMPATIBILITY-AUDIT.md` (2026-10-19) | Tijdperk vóór TLS/dedupe — gaps 2/3 inmiddels gefixt; live gaps: DOUT1 (11) + verbindingsstatus (12) |
| `reports/RP001` | Eerste FMC920-connectie via Pinggy (~80%) — opgevolgd door productie |
| `reports/RP003` | Stakeholder-overzicht fase 1–2; testtabellen accuraat, "nog te verifiëren"-lijst grotendeels opgelost |
| `docs/beslissingen/` 003/004/007/008/009/011 | Beslissingen met "superseded"-header (zie kop in elk bestand) |

## Bekende issues (dev-omgeving)

- **Playwright-herlaad-loop in dev**: op dit "slow filesystem"-systeem raakt de
  Turbopack-watcher soms in een toestand waarbij pagina's blijven herladen
  ("Fast Refresh rebuilding" zonder wijzigingen) — `test:map`/`test-trackers-ui`
  hangen dan bij het inlogscherm. **Niet productie-relevant** (geen HMR in
  productiebuilds); werkoplossing: dev-server herstarten. Productie is hierop
  GEVERIFIEERD (2026-11-21): https://autosab.duckdns.org/login rendert normaal,
  geen loop — de productiebuild heeft geen HMR/watcher. De dev-server crashte
  ook enkele keren tussen sessies door (poort 3000 vrij); herstarten volstaat.
- **Flakieke externe afhankelijkheden in tests**: de geocode-check in `test:map`
  hangt aan de externe geocode-API (op sommige netwerken geblokkeerd) — bij
  herhaling groen. De kaarttegels komen van de CARTO-CDN (voyager); OSM's
  tileserver rate-limitte (429) en gaf lege tegels bij intensief testen.
- **Deploy-les (2026-11-22, deploy16)**: de tar miste `teltonika/` → `gps-tcp`
  crashte (MODULE_NOT_FOUND) en health meldde `degraded` terwijl web/jobs
  wél draaiden. Hersteld vanuit de `.old`-backupsnap. Vaste checklist staat nu
  in `RUNBOOK-NETCUP.md` §"Update-deploy": teltonika + scripts verplicht,
  bouwen vóór swap, migrate als root (gps mag het env-bestand niet lezen),
  health moet de **globale** `"status":"ok"` matchen (niet de subchecks).
- **Tweede schaduw van dezelfde valkuil (2026-11-22, FMC920 offline)**:
  `--exclude=teltonika` sloot óók `src/app/api/ingest/teltonika/` uit (tar
  matcht overal in het pad) → ingest-route ontbrak in de build → gps-tcp
  kreeg 404 op elke AVL-batch (`accepted:0`) → apparaat bleef "offline"
  terwijl IMEI/records wél aankwamen. Hersteld met run3-deploy (tar met
  beide mappen + ingest-routecheck in het health-blok: 400/401 = bestaat,
  404 = rollback). Les: controleer vóór upload met
  `tar -tzf ... | grep -E 'ingest/teltonika/route.ts|^teltonika/server.mjs'`.
