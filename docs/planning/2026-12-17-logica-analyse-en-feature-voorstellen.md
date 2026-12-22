# Logica-analyse & feature-voorstellen — GPS-tracking-platform

**Datum:** 2026-12-17
**Auteur:** senior product-/solution-architect (subagent-rapport)
**Scope:** logica- en architectuuranalyse van de kernprocessen, verbetervoorstellen
en 12 feature-voorstellen, allemaal gebaseerd op de échte code in `src/`,
`prisma/schema.prisma`, `teltonika/server.mjs` en `scripts/jobs.ts`.

> **Let op:** dit rapport is **read-only** onderzoek. Er is geen enkele
> bestaande broncode, config of docs gewijzigd; alleen dit nieuwe bestand is
> toegevoegd. `docs/Software-Dev-Space/` is niet betreden.

---

## 1. Samenvatting

De basis van het systeem is opvallend degelijk: de AVL-ACK/dedupe-keten
(`teltonika/server.mjs` → `/api/ingest/teltonika` → `(deviceId, recordHash)`),
de default-deny route-guard (`src/proxy.ts`), slot-idempotentie in de
job-runner (`src/lib/jobs/runner.ts`), timing-safe login, CSV-injectiebeveiliging
en soft delete met confirm-plicht zijn stuk voor stuk goed doordachte keuzes.

De analyse vindt daarnaast **40 bevindingen** (9× P1, 22× P2, 9× P3), waarvan
de belangrijkste in drie categorieën vallen:

1. **Stille functionele breuken** — regels die *nooit* vuren (dode operators,
   0-truthiness), regelcondities die *niet worden opgeslagen* bij bewerken,
   en taken die op de dag zelf al `overdue` worden. Dit zijn product-bugs die
   de gebruiker niet terugziet als foutmelding, maar als "werkt niet".
2. **Auth-gat** — `User.isActive` wordt nergens gecontroleerd (login, sessie,
   API-keys): een gedeactiveerde gebruiker kan opnieuw inloggen.
3. **Schaalbaarheid & fouttolerantie** — per-record inserts in de
   ingest-lus, regels/geofences/ontvangers die per GPS-punt uit de DB komen,
   retentie die 2 tabellen opruimd, en gefaalde jobslots die nooit worden
   herhaald.

De 12 features (§4) bouwen voort op bestaande modellen (`IngestSource`,
`VehiclePerson`, `IngestPoint.ioData`, `Task`/`TaskValidation`, `Notification`,
`jobs/runner`) en zijn geordend op waarde per moeite.

### Prioriteiten (toplijst)

| # | Actie | Bevindingen | Waarom nu |
|---|---|---|---|
| 1 | `isActive`-controle in login + sessie + API-keys | A-01 (P1) | Beveiliging: deactiveren is nu niet bindend |
| 2 | Regels-engine repareren: operators, 0-truthiness, cooldown/sluit-mechanisme | C-01…C-03 (P1) | Alerts zijn de kernbelofte; nu deels dood |
| 3 | `PATCH /api/rules/[id]` slaat condities op | C-04 (P1) | Gebruiker denkt dat hij opslaat; gebeurt niet |
| 4 | Taken-dueDate naar einde-dag in settings-tijdzone | E-01 (P1) | Taken "vandaag" worden om 09:00 al te laat |
| 5 | Batch-inserts + sampledAt-guards in ingest | B-01, B-03 (P1) | Latency → ACK-0-druk; sprongen op de kaart |
| 6 | Idempotentie voor het mobiele app-pad | B-02 (P1) | Dubbele GPS-punten bij herverzending |
| 7 | Cache voor regels/geofences/ontvangers + begrensde concurrency | B-04 (P2) | Vloot-schaal: nu ~5 extra queries per punt |
| 8 | Retentie uitbreiden + gefaalde slots herhalen | F-01, F-02 (P2) | Tabellen groeien onbeperkt; gemiste opruiming |
| 9 | SSE: sessie hercontrole + resume | G-01, G-02 (P2) | Uitgelogde gebruiker blijft data zien |
| 10 | Audit leesbaar maken + dekking aanvullen | H-01, H-02 (P2) | Audit die niemand kan lezen is geen audit |

---

## 2. Logica-analyse

### 2.1 De kernprocessen in het kort

| Proces | Pad (exacte bestanden) | Wat goed werkt | Wat kwetsbaar/omslachtig is |
|---|---|---|---|
| **Data-ingest AVL** | `teltonika/server.mjs` (TCP/TLS, CRC, ACK) → `deploy/nginx/gps-tcp-stream.conf` → `POST /api/ingest/teltonika` (`src/app/api/ingest/teltonika/route.ts`) → `IngestPoint` + `GpsDevice` + `IngestSource` | CRC/timeout/ACK-filosofie, dedupe via `(deviceId, recordHash)`, corrupte records worden geskipt i.p.v. het hele frame te verwerpen, conditional update op `GpsDevice.lastFixAt` | Per-record `create` in een lus; voertuigpositie-update *zonder* sampledAt-guard; geen transactie; per punt worden regels/geofences/ontvangers uit de DB geladen |
| **App-/browser-ingest** | `POST /api/ingest` (`src/app/api/ingest/route.ts`), pad 1 = `X-Tracker-Key`, pad 2 = `X-API-Key` + naam-upsert | Owner-takeover-fix, rate-limit per credentieel, legacy `event_id`-idempotentie | Het trackerKey-pad heeft **geen** idempotentie; upsert + point-create + update in losse calls |
| **Sessie/auth** | `src/proxy.ts` (default-deny, sliding expiration) → `src/lib/auth-session.ts` (DB-rij + httpOnly cookie) → `requireAuth`/`requireAdmin` (`src/lib/api-helpers.ts`) | Server-side sessies, geen JWT, 2FA met onvervalsbare pending-token (`src/lib/two-fa.ts`), max 5 sessies, audit bij login | `isActive` wordt nergens gecheckt; verlopen sessies worden nooit opgeruimd; SSE-checkt de sessie maar één keer |
| **Regels-engine** | `processIngest()` (`src/lib/rules/events.ts`) → `evaluateRules()` (`src/lib/rules/engine.ts`) → `handleViolation` → `Event` + `EventPoint` + `Notification` + optioneel `Task` | Zuivere engine-functies, bewijs (pre/post-punten), versie-snapshot op events, soft-deleted bronnen worden overgeslagen | Dode operators, 0-truthiness, cooldown van 5 min op *starttijd*, geen sluit-mechanisme, `durationSec`/`consecutive` worden nooit geëvalueerd, PATCH drooit condities |
| **Retentie/jobs** | `scripts/jobs.ts` (daemon 60 s of `--once`) → `runDueJobs()` (`src/lib/jobs/runner.ts`) → `deadline-check.ts`, `location-check.ts`, `retention.ts`; logging in `JobRun` | Slot-idempotentie via unieke `slotKey`, TZ-aware planning (`schedule.ts`, 2-pass DST), `overdueNotifiedAt`-markers, batch-gewijs deleten | Retentie raakt 2 tabellen; failed/stale-`running` slots worden nooit herhaald; geen mutex op de 60 s-tick |
| **SSE-stream** | `src/lib/realtime.ts` (in-process EventEmitter) → `GET /api/stream` (`src/app/api/stream/route.ts`) → client `src/lib/use-realtime.ts` (refcount + backoff) met polling-fallback in `src/lib/use-map-data.ts` | Coalescing 1/s per client, heartbeat 25 s, tenancy-filter, `X-Accel-Buffering: no`, nette cleanup bij abort | Sessie één keer gecheckt; geen `id:`/resume; geen notificatie-events; single-instance |
| **Notificaties** | `createNotifications()` (`src/lib/rules/events.ts`), `src/lib/geofence-notify.ts`, `deadline-check.ts`, `location-check.ts` → `Notification` (alleen `in_app`) → bel + toast in `src/app/app/(fleet)/layout.tsx` / `src/components/toast-stack.tsx` | Eigen meldingsteksten met `{vehicle}`, ontvangers = admins + eigenaar, idempotente markers per kanaal | Alleen in-app; vuur-en-vergeet; twee onafhankelijke 10-s-pollers; geen dedupe/retentie |
| **Taken-validatie** | `/api/tasks` (+ `[id]`) → `TaskValidation` → job `runLocationCheck()` (`src/lib/jobs/location-check.ts`) | Dubbele idempotentie-lagen (`checkedAt`, `violatedNotifiedAt`), geocode-status zichtbaar in de UI, radius-configuratie | `dueDate` date-only = middernacht UTC; "geen GPS-punt" telt als overtreding; hard delete; geen statusstatemachine |
| **Prullenbak/audit** | soft delete op `Person`/`IngestSource`/`ManagedLocation`/`Route` → `/api/trash` → restore/purge; `logAudit()` (`src/lib/audit.ts`) | Confirm-plicht bij purge, tellingen van afhankelijkheden, audit wordt overal waar het telt aangeroepen | Audit is write-only (geen lees-API), onvolledige dekking, prullenbak dekt niet alles, taken hard delete |

### 2.2 Bevindingen

Ernst: **P1** = nu aanpakken (fout in productielogica/beveiliging) ·
**P2** = volgende sprint (correctheid/schaal/fouttolerantie) ·
**P3** = backlog (hygiëne/klein).

#### A. Authenticatie & sessies

| ID | E | Bevinding (bewijs) | Impact |
|---|---|---|---|
| A-01 | P1 | **`User.isActive` wordt nergens gecontroleerd.** De login-route (`src/app/api/auth/login/route.ts`, vóór `createSession` op regel 83) checkt alleen wachtwoord + 2FA; `getAuth()` (`src/lib/auth-session.ts:65-87`) en de proxy (`src/proxy.ts:39-93`) lezen sessie + user maar negeren `isActive`; `validateApiKey()` (`src/lib/api-keys.ts:30`) checkt alleen de key. Deactiveren (`src/app/api/users/route.ts:61-67`) trekt wél bestaande sessies in, maar een **nieuwe login werkt gewoon** en bestaande API-keys blijven data versturen. | Deactivatie/ontslag is niet bindend — gebruiker + key blijven actief. |
| A-02 | P3 | **Sessiehygiëne:** verlopen/uitgelogde sessies worden nooit opgeruimd (alleen `deleteMany` bij logout of bij overschrijden van 5 sessies, `src/lib/auth-session.ts:35-47`); `revokedAt`-rijen blijven staan. Daarnaast is `createSession` niet transactioneel: twee gelijktijdige logins zien allebei `< 5` en creëren samen een 6e sessie. | `sessions`-tabel groeit onbeperkt; limiet is niet hard. |
| A-03 | P3 | **In-memory rate-limiters resetten bij herstart** (`src/lib/rate-limit.ts:1-5`): login 5/15 min, 2FA 5/5 min, ingest 1200/uur, auto-registratie 20/uur. nginx (`deploy/nginx/gps-web.conf:15-16,66`) vangt de grootste pieken, maar de app-limieten zelf zijn per proces en per herstart leeg. | Tijdelijke brute-force-vensters na elke deploy/restart. |

#### B. Data-ingest (AVL → ingest → DB)

| ID | E | Bevinding (bewijs) | Impact |
|---|---|---|---|
| B-01 | P1 | **Per-record inserts in een lus.** `src/app/api/ingest/teltonika/route.ts:214-247` doet per record één `prisma.ingestPoint.create` (sequentiële roundtrips). Een batch van enkele honderden records nadert de 12 s timeout van `forwardToWeb` (`teltonika/server.mjs:293`), wat een ACK-0 en dus **herverzending van de hele batch** oplevert (extra load, tijdelijk verkeerde volgorde in de DB). | Latency × records; vermijdbare resend-druk. |
| B-02 | P1 | **Geen idempotentie voor het mobiele app-pad.** `trackerIngest()` (`src/app/api/ingest/route.ts:88-101`) maakt zonder hash of sleutel een `IngestPoint` aan; de unieke constraint `@@unique([deviceId, recordHash])` (`prisma/schema.prisma:458`) dekt dit niet omdat `deviceId` daar `NULL` is. Een retry na timeout/dubbele zending = dubbel GPS-punt. | Vertekent afstand, ritdetectie en rapportages. |
| B-03 | P1 | **Voertuigpositie-update is niet sampledAt-conditional.** Het apparaatrecord wél (`updateMany` met `lastFixAt < …`, `src/app/api/ingest/teltonika/route.ts:256-264`), maar `ingestSource.update` op regel 311-328 schrijft `latitude/longitude/sampledAt/lastCalc*` ongeconditieerd. Een trager of teruggevoerd frame zet de kaartpositie terug en verplaatst de afstandsreferentie. | "Springende" auto's; afstandsaccumulatie vanuit een oud referentiepunt. |
| B-04 | P2 | **Per punt zware DB-lezingen + onbegrensde fan-out.** `processIngest` laadt *alle* actieve regels met condities + geofence (`src/lib/rules/engine.ts:55-60`), `checkGeofenceTransitions` laadt *alle* actieve geofences én *alle* admins (`src/lib/geofence-notify.ts:55-78`) — bij elke enkele GPS-punt van elk voertuig. Beide worden fire-and-forget aangeroepen (`src/app/api/ingest/teltonika/route.ts:345,376`) zonder queue of concurrency-limiet. | O(n) queries per punt; event-loop-belasting groeit lineair met de vloot. |
| B-05 | P2 | **Race bij auto-registratie.** `findOrCreateHardwareTracker` (`src/lib/tracker-identity.ts:120-161`): twee gelijktijdige eerste frames van dezelfde onbekende IMEI doen allebei `findUnique` → `null` → beide `gpsDevice.create` → één P2002 → **500** → ACK-0 → resend. | Kortdurende 500-serie bij ontkoppelen van nieuwe hardware. |
| B-06 | P2 | **Geen transactie tussen punt en bron-update.** In beide ingest-routes staat `ingestPoint.create` en `ingestSource.update` los van elkaar (`src/app/api/ingest/route.ts:88-146`); een crash ertussen laat een punt achter zonder bijgewerkte bron-status/km-stand. Voor hardware vangt dedupe de resend, voor app niet (B-02). | Half-bijgewerkte state; lastCalc* kan achterblijven. |
| B-07 | P3 | **Auto-registratie-limiter is globaal en in-memory** (`src/app/api/ingest/teltonika/route.ts:17-19,116`): één bucket voor alle IMEI's samen, gedeeld door de hele vloot, reset bij herstart. | Legitieme uitbreiding kan 429 krijgen; herstart wist de teller. |

#### C. Regels-engine & events

| ID | E | Bevinding (bewijs) | Impact |
|---|---|---|---|
| C-01 | P1 | **Dode operators.** `evaluateCondition()` (`src/lib/rules/engine.ts:118-208`) heeft geen case voor `outside_hours`, `outside_days`, `eq`, `neq` (snelheid), `enters_geofence`, `leaves_geofence` → valt terug op `met: false`. De compenserende `outside_hours`-blok (`engine.ts:304-314`) is **onbereikbaar**, omdat de schedule-gate erboven (`engine.ts:246`) de regel al heeft geskipt. De UI biedt "Buiten uren" wél aan (`src/app/app/(fleet)/rules/page.tsx:56`) en de API accepteert alle operators (`src/app/api/rules/route.ts:10`). | Regels die *stil nooit* vuren; gebruiker merkt het niet. |
| C-02 | P1 | **0-truthiness.** `if (!cond.value1)` blokkeert waarde 0: `hour_of_day` (`engine.ts:157`) → "tussen 00:00 en 06:00" werkt nooit; `day_of_week` (`engine.ts:171`) → zondag (0) kan nooit geselecteerd worden. | Planningsregels voor nacht/weekend falen onzichtbaar. |
| C-03 | P1 | **Event-spam + nooit sluiten.** Cooldown is 5 min gedefinieerd op de *starttijd* van een recent event (`src/lib/rules/events.ts:11,38-46`): een aanhoudende overtreding maakt dus **elke 5 min een nieuw event + notificatie**. Het sluit-mechanisme `processStaleEvents()` (`events.ts:225-257`) is geëxporteerd maar nergens aangeroepen (bevestigd in `docs/architecture/CODEBASE_GUIDE.md` §E) → open events blijven eeuwig open en `durationSec` stopt met groeien. | Meldingsspam + vervuild alerts-overzicht. |
| C-04 | P1 | **`PATCH /api/rules/[id]` drooit condities stilzwijgend.** Het toegestane-velden-lijstje (`src/app/api/rules/[id]/route.ts:21-30`) bevat `conditions` niet, terwijl het bewerkformulier ze meestuurt (`src/app/app/(fleet)/rules/page.tsx:204-222`) en de UI een succes meldt. | Bewerken van een regel-conditie lijkt te lukken maar gebeurt niet. |
| C-05 | P2 | **`durationSec`, `consecutive`, `thresholdMin`, `thresholdMax` worden opgeslagen maar nooit geëvalueerd** (schema `prisma/schema.prisma:539-544`; geen enkele vermelding in `src/lib/rules/engine.ts`). Elke enkele overschrijding telt meteen als overtreding. | Geen debounce → flits-events door GPS-ruis; dode configvelden. |
| C-06 | P2 | **Race → dubbele open events.** `handleViolation` doet eerst `findFirst` (geen transactie, geen unieke deelindex) en daarna `create` (`src/lib/rules/events.ts:38-80`). Twee gelijktijdige ingest voor hetzelfde voertuig kunnen allebei "geen recent event" zien. | Dubbele events/notificaties onder load. |
| C-07 | P2 | **Twee parallelle geofence-detectiepaden.** De regel-engine kent alleen "binnen = overtreding" en dat enkel als de geofence de enige voorwaarde is (`engine.ts:288-301`); enter/exit bestaat alleen in `src/lib/geofence-notify.ts` (stateless, twee opeenvolgende posities). Richting wordt dus nooit door de regel gebruikt, en bij out-of-order punten (zie B-03) kunnen valse overgangen ontstaan. | Dubbele logica, geen enter/exit in regels, kwetsbaar voor volgordefouten. |
| C-08 | P2 | **`PATCH /api/rules/[id]` heeft geen Zod-validatie** (alleen een allowed-lijst met ruwe `body[key]`-copie, `src/app/api/rules/[id]/route.ts:17-30`). Foutieve types of strings in `weekdays`/`timeFrom` → Prisma-500 of stille garbage in de DB. | Inconsistente foutafhandeling t.o.v. de rest van de API (conventie: Zod → 400). |

#### D. Notificaties

| ID | E | Bevinding (bewijs) | Impact |
|---|---|---|---|
| D-01 | P2 | **Alleen `in_app`** (`prisma/schema.prisma:77-79`) en vuur-en-vergeet: `createMany` zonder retry (`src/lib/rules/events.ts:201-210`). Als niemand de pagina open heeft, is een kritieke melding weg. | Geen bereik buiten de browser; geen leveringsbewijs. |
| D-02 | P2 | **Notificaties gaan niet mee over SSE** en worden door **twee onafhankelijke pollers** opgehaald: de bel in `src/app/app/(fleet)/layout.tsx:80,146` (10 s) én `src/components/toast-stack.tsx:30,55` (10 s). | Dubbele requests/latency; SSE wordt niet benut voor het belangrijkste "nieuwe melding"-signaal. |
| D-03 | P3 | **Geen dedupe-sleutel en geen retentie op `Notification`**: zelfde gebeurtenis kan via meerdere paden meerdere rijen geven; de retentie-job ruimt `Notification` niet op (`src/lib/jobs/retention.ts`). | Tabel groeit onbeperkt; bel toont ruis. |

#### E. Taken & taken-validatie

| ID | E | Bevinding (bewijs) | Impact |
|---|---|---|---|
| E-01 | P1 | **Date-only `dueDate` wordt middernacht UTC.** Het formulier stuurt `"YYYY-MM-DD"` (`src/app/app/(fleet)/tasks/page.tsx:399-400`), de Zod-schema accepteert dat (`src/app/api/tasks/route.ts:13-16`) en `new Date("2026-12-17")` = `2026-12-17T00:00Z` (regel 99). De deadline-job markeert dan op **09:00 van de due-dag zelf** al `overdue` (`src/lib/jobs/deadline-check.ts:34-40`). | Een taak "voor vandaag" is 's ochtends al te laat; verkeerde SLA-beeldvorming. |
| E-02 | P2 | **Geen statusstatemachine en geen referentie-validatie.** `PATCH /api/tasks/[id]` checkt alleen of de waarde in de enum staat (`src/app/api/tasks/[id]/route.ts:32-47`): `done → open`, `cancelled → done` en handmatig `overdue` zijn allemaal mogelijk; `assigneeId` wordt niet gecheckt op bestaan (regel 63) → FK-fout = 500. | Inconsistente takenstatus; onbehandelde 500's. |
| E-03 | P2 | **Taken hard delete + geen paginatie.** `prisma.task.delete` (`src/app/api/tasks/[id]/route.ts:88`) zonder prullenbak, terwijl personen/voertuigen/locaties/routes soft delete hebben; `GET /api/tasks` haalt alles op zonder `take` (`src/app/api/tasks/route.ts:53-63`). | Audit wijst naar niet-bestaande taken; lijst wordt trager naarmate taken groeien. |
| E-04 | P2 | **"Geen GPS-punt" telt als overtreding.** In `runLocationCheck` wordt `distanceM == null` als `ok = false` behandeld (`src/lib/jobs/location-check.ts:126-141`) → melding "positie onbekend" bij een offline tracker. Bovendien is de volgorde `checkedAt`-zetten (regel 131-134) vóór het versturen van de melding (regel 164-180): crash ertussen = nooit gemeld; crash erna = dubbel gemeld. | Valse of dubbele meldingen; niet-crashveilig. |
| E-05 | P3 | **Validaties die nooit kunnen draaien worden stil genegeerd:** de job filtert op `geocodeStatus: "valid"` (`src/lib/jobs/location-check.ts:75`); de takenlijst toont geen "controle kan niet draaien"-indicator (alleen het formulier toont geocode-status, `tasks/page.tsx:506-521`). | Gebruiker weet niet dat een controle nooit zal uitvoeren. |

#### F. Retentie & background-jobs

| ID | E | Bevinding (bewijs) | Impact |
|---|---|---|---|
| F-01 | P2 | **Retentie ruimt alleen `IngestPoint` en afgeronde `Event` op** (`src/lib/jobs/retention.ts:42-83`). Niet opgeruimd: verlopen `Session`, gelezen/oude `Notification`, `AuditLog`, `JobRun`, uploads bij definitief verwijderde entiteiten, prullenbak-records na X dagen, soft-deleted `GpsDevice`. | Onbeperkte tabelgroei op een VPS met dagelijkse backups. |
| F-02 | P2 | **Gefaalde of onderbroken slots worden nooit herhaald.** De runner maakt eerst de `JobRun`-rij en skipt bij unieke constraint (`src/lib/jobs/runner.ts:66-80`); een `failed`- of door een crash achtergebleven `running`-rij blokkeert dat slot voorgoed (retentie: 1× per dag; deadline: tot het volgende slot). | Eén DB-storing betekent een gemiste ronde; `running`-rijen blijven plakken. |
| F-03 | P3 | **Job-runner-robustheid:** `setInterval` roept `runOnce` aan zonder mutex (`scripts/jobs.ts:82-84`) → overlappende runs bij trage uitvoering; en elke create-fout in `runRetentionSlot` wordt stilzwijgend als "al gedraaid" behandeld (`scripts/jobs.ts:21-27`), ook een algemene DB-storing. | Mislukte retentie zichtbaar als "gedraaid"; onnodige overlap. |

#### G. SSE / realtime

| ID | E | Bevinding (bewijs) | Impact |
|---|---|---|---|
| G-01 | P2 | **Sessie wordt één keer gecheckt bij connect** (`src/app/api/stream/route.ts:30-33`); de heartbeat (regel 109) en het abonnement (regel 91-107) hercontroleren nooit. Na logout, revocation of deactivering blijft de browser posities ontvangen tot hij zelf disconnect. | Data-lek bij uitgelogde/gedeactiveerde sessies. |
| G-02 | P2 | **Geen resume en geen snapshot.** De stream stuurt geen `id:`-velden (`src/app/api/stream/route.ts:45-52`) en de client start na herverbinding leeg (`src/lib/use-realtime.ts:53-65`); tot de fallback-poll (60 s, `src/lib/use-map-data.ts:123-127`) toont de kaart verouderde posities. | Trage, zichtbare "frozen map" na netwerkfout/deploy. |
| G-03 | P3 | **In-process eventbus = single-instance drempel** (`src/lib/realtime.ts:1-12`), met nginx-upstream op één proces (`deploy/nginx/gps-web.conf:7`). De keuze is bewust gedocumenteerd, maar er is geen wakende drempel: een tweede web-proces breekt SSE stil. | Toekomstige horizontale schaal wordt onopgemerkt slecht. |

#### H. Prullenbak & audit

| ID | E | Bevinding (bewijs) | Impact |
|---|---|---|---|
| H-01 | P2 | **Audit is write-only:** `logAudit()` (`src/lib/audit.ts`) schrijft weg, maar er is geen enkele `auditLog.findMany` in `src/` → geen endpoint, geen pagina, geen retentie. | Niet-aantoonbaar voor beheer/controle; tabel groeit. |
| H-02 | P2 | **Audit-dekking onvolledig:** person- en voertuig-**bewerkingen** worden niet gelogd (`src/app/api/persons/[id]/route.ts:56-78`, `src/app/api/vehicles/[id]/route.ts:119` — import aanwezig, alleen purge/delete gebruiken hem) en API-key aanmaken/intrekken helemaal niet (`src/app/api/keys/route.ts`, `src/app/api/keys/[id]/route.ts`). Ook geen logout/rolwissel-events. | Juist wijzigingen aan gevoelige records ontbreken in het spoor. |
| H-03 | P3 | **Prullenbak dekt alleen `persons` en `vehicles`** (`src/app/api/trash/route.ts:14-73`); locaties/routes hebben een eigen "verwijderd"-filter, trackers/`GpsDevice` en taken hebben er geen (zie E-03). | Verschillende herstel-paden; geen centraal overzicht "wat is weggegooid". |

#### I. Rapporten & overzicht

| ID | E | Bevinding (bewijs) | Impact |
|---|---|---|---|
| I-01 | P2 | **N+1 en alles-in-geheugen:** het `availability`-rapport telt per voertuig apart (`src/app/api/reports/route.ts:134-137`); alle rapporten laden volledige tabellen en bouwen de CSV synchroon in het verzoek (regel 242-280) zonder streaming of rijlimiet. | Traag/geheugen-last bij groeiende events-tabel. |
| I-02 | P2 | **Status-inconsistentie tussen endpoints.** `/api/overview` en `/api/ingest/sources` rekenen op `source.receivedAt` (`src/app/api/overview/route.ts:50-57`, `src/app/api/ingest/sources/route.ts:27-52`), terwijl `/api/vehicles` het maximum van `device.lastSeenAt` en `source.receivedAt` neemt (`src/app/api/vehicles/route.ts:89-95`); drempels lopen uiteen: 120/900 s vs 7200/21600 s (`src/lib/config.ts:12-17`). | Dashboard-teller kan afwijken van de voertuiglijst voor hardware-trackers met zeldzame rapportage. |
| I-03 | P3 | **Overview laadt alle bronnen per poll** (15 s, `src/lib/use-map-data.ts:156`) in plaats van SQL-aggregatie (`src/app/api/overview/route.ts:20-24`). | Onnodige overdracht per dashboard-refresh. |

#### J. Tenancy & autorisatie

| ID | E | Bevinding (bewijs) | Impact |
|---|---|---|---|
| J-01 | P2 | **`Person`, `Geofence` en `Rule` hebben geen eigenaar** (`prisma/schema.prisma:274-297,654-672,524-579`) terwijl `IngestSource` dat wél heeft. Elke ingelogde gebruiker mag dus elke person aanpassen/verwijderen/herstellen (`src/app/api/persons/[id]/route.ts:136-152`) en ziet alle geofences/regels. | Onvolledig tenancy-model: rol `user` is niet echt afgeschermd buiten voertuigen. |
| J-02 | P3 | **`/api/events` overschrijft het `vehicleId`-filter** voor niet-admins: `where.vehicleId = { in: … }` vervangt de waarde uit de querystring (`src/app/api/events/route.ts:33-39`). | Filter op één voertuig werkt voor niet-admins niet. |

### 2.3 Prioritering

**P1 — in de eerstvolgende wijzigingsronde (9):** A-01, B-01, B-02, B-03,
C-01, C-02, C-03, C-04, E-01.
Reden: dit zijn óf beveiligingsgaten, óf functionaliteit die de gebruiker
bestelt en die stilletjes niet werkt. Geen architectuurwijziging nodig —
kleine, lokale patches met een test erbij.

**P2 — volgende sprint (22):** B-04…B-06, C-05…C-08, D-01, D-02, E-02…E-04,
F-01, F-02, G-01, G-02, H-01, H-02, I-01, I-02, J-01.
Reden: correctheid onder concurrency, schaalbaarheid van de ingest-pipeline en
fouttolerantie van de jobs — pijnlijk zodra de vloot of het datavolume groeit.

**P3 — backlog (9):** A-02, A-03, B-07, E-05, F-03, G-03, H-03, I-03, J-02.

---

## 3. Verbeteringen (hoe je het oplost)

Geordend thematisch; elke verbetering verwijst naar de bevinding(en) die hij
lost. Bewust in volgorde van *klein en lokaal* naar *structureel*.

### 3.1 Auth & sessie (A-01, A-02, A-03, G-01)

1. **`isActive` op drie plekken, één helper.** Voeg
   `assertUserActive(user)` toe in `src/lib/api-helpers.ts` en pas toe in:
   - `src/app/api/auth/login/route.ts` vóór `createSession` (403 "Account
     gedeactiveerd", audit `auth.login_blocked`);
   - `src/lib/auth-session.ts::getAuth()` (retourneer `null` bij
     `!session.user.isActive`) — daarmee zijn *alle* `requireAuth`-routes en
     `src/proxy.ts` in één klap gedekt;
   - `src/lib/api-keys.ts::validateApiKey()` (`key.user.isActive`).
   Test: uitbreiding in `scripts/test-authz.mjs` (deactiveer → login 403,
   bestaande sessie 401, key 401).
2. **Sessie-hercontrole in de SSE.** In `src/app/api/stream/route.ts` de
   heartbeat-timer (25 s) laten afwisselen: elke 4e hartslag `getAuth()` opnieuw
   uitvoeren en bij `null` `cleanup()` aanroepen. Kost 1 DB-query per minuut per
   verbinding — verwaarloosbaar t.o.v. de polletjes die je ermee vervangt.
3. **Opschoning.** Nieuwe idempotente job `session-cleanup` (patroon G5 uit
   `docs/architecture/CODEBASE_GUIDE.md`) die `expiresAt < nu` of `revokedAt`
   niet-null verwijdert; ophangen aan `runDueJobs()` in `src/lib/jobs/runner.ts`.
   `createSession`: verhoog de limiet controleerend met
   `prisma.$transaction` of een `createMany`-met-count, zodat 6 sessies niet
   mogelijk zijn.
4. **Rate-limits persistent maken wanneer het ertoe doet:** login-failures in
   `AuditLog` of een kleine `login_attempts`-tabel tellen (nginx blijft de
   first line). Pas alleen toe als de drempel bereikt is — nu is nginx
   `web_auth` (10 r/m) voldoende dekking.

### 3.2 Ingest-pipeline (B-01…B-07)

1. **Batch-insert.** In `src/app/api/ingest/teltonika/route.ts` de lus
   vervangen door `prisma.ingestPoint.createMany({ data, skipDuplicates: true })`
   in stappen van ≤ 1000; `stored = insertedCount`,
   `duplicates = records.length - insertedCount`. De unieke constraint
   `(deviceId, recordHash)` blijft daarmee de dedupe-autoriteit. Resultaat: 1
   roundtrip i.p.v. N, ruim binnen de 12 s timeout.
2. **Idempotentie voor het app-pad.** Bereken dezelfde canonische
   `recordHash` in `src/app/api/ingest/route.ts` (functie verplaatsen naar
   `src/lib/tracker-identity.ts` of nieuw `src/lib/ingest-hash.ts`) en voeg een
   unieke deelindex toe:
   `@@unique([sourceId, recordHash])` met `recordHash`-vulling voor app-punten
   (of een partiële index `WHERE device_id IS NULL`). P2002 → `duplicate: true`
   teruggeven in plaats van een nieuw punt.
3. **Eén centrale position-toepasser.** De drie routes dupliceren
   afstand + update + SSE + geofence. Introduceer
   `applyVehiclePosition(sourceId, { lat, lon, sampledAt, … })` in bijvoorbeeld
   `src/lib/tracking-state.ts` of nieuw `src/lib/ingest/apply-position.ts` met:
   - conditional update (`updateMany` met
     `OR: [{ sampledAt: null }, { sampledAt: { lt: sampledAt } }]`) — hetzelfde
     patroon dat al bij `GpsDevice.lastFixAt` werkt (B-03);
   - afstandsaccumulatie in dezelfde `updateMany`-call;
   - daarna pas SSE-publish + geofence-check, alleen als de update iets
     veranderde (regel `count > 0`).
   Dit is tevens de plek voor B-06: pak `ingestPoint`-insert en
   bron-update in één `prisma.$transaction`.
4. **Cache met write-invalidatie voor "langzame" data (B-04).** Regels,
   geofences en het ontvangers- zijn zeldzaam gewijzigd en worden bij elk punt
   gelezen. Implementeer een module-level cache in `src/lib/rules/engine.ts`
   (`loadActiveRules`, TTL 15 s) en `src/lib/geofence-notify.ts`, met
   expliciete invalidatie vanuit de mutatie-routes
   (`/api/rules`, `/api/geofences`). Patronen: *cache-aside + write-through*
   — betrouwbaarder dan TTL alleen en geen extra infrastructuur nodig.
   Alternatief op langere termijn: `LISTEN/NOTIFY` vanuit Prisma-triggers, maar
   dat is nu te vroeg.
5. **Begrensde concurrency.** Vervang het onbegrensde fire-and-forget door een
   kleine per-voertuig-semafore (eigen `Map<sourceId, Promise>`-keten, ~20
   regels) of `p-limit` (npm, ~1 kB) met een globale limiet (bv. 8). Zo kan één
   drukke batch de event-loop niet platleggen en blijft de volgorde per voertuig
   behouden (belangrijk voor geofence-richting, zie C-07).
6. **Race bij auto-registratie (B-05):** vang P2002 in
   `findOrCreateHardwareTracker` opnieuw met `findUnique` en geef die rij terug.
7. **Limiter verfijnen (B-07):** sleutel per IMEI-prefix (eerste 8 cijfers) of
   per remote-IP i.p.v. één globale bucket; reset-bij-herstart oplossen door de
   teller in de DB te bewaren als de drempel bereikt is.

### 3.3 Regels-engine (C-01…C-08)

1. **Operator-matrix als test.** Voeg een tabeltests toe (nieuw
   `scripts/test-rules-operators.mts` of, aanbevolen, unit-tests met vitest,
   zie 3.8) die per `RuleFieldType × RuleOperator` vastlegt wat de bedoeling is:
   `implemented` of `explicitly unsupported`. Daarna:
   - `eq`/`neq` implementeren voor `speed_kmh`/`latitude`/`longitude` (3 regels
     code) óf uit de Zod-enum in `src/app/api/rules/route.ts:10 verwijderen;
   - `outside_hours` écht maken: de schedule-gate (`engine.ts:246`) laten
     bypassen voor regels met die operator, of — beter — de operator
     herinterpreteren als "conditie geldt alleen buiten het planningvenster"
     en dat in `matchesSchedule`-termen formuleren;
   - `enters_geofence`/`leaves_geofence` koppelen aan de richtingbepaling uit
     §3.4 (C-07), of de UI-optie `outside_hours` (`rules/page.tsx:56`) en de
     Zod-enum daaruit schrappen zodat de gebruiker geen dode knoppen ziet.
2. **0-truthiness wegwerken (C-02):** `if (cond.value1 == null)` in
   `engine.ts:157` en `:171`; zelfde check in `matchesSchedule` voor
   lege strings. Eén regressietest: regel "tussen 00:00–06:00" en "zondag".
3. **Event-levenscyclus (C-03, C-06):**
   - Cooldown herformuleren naar *laatste overtredings-tijd*: bij elke hit het
     bestaande open event bijwerken (dat gebeurt al, `events.ts:48-64`) en
     `startTime`-gebaseerde cooldown vervangen door "geen nieuw event zolang er
     een open event is voor (rule, vehicle)" — dus **geen venster**, met
     `endTime` als sluitpunt;
   - `processStaleEvents()` aansluiten op de job-runner als eigen
     `jobName` (`stale-event-close`, elk interval 5 min — patroon G5). Nodig om
     open events te sluiten zodra het voertuig weer normaal rapporteert;
   - data-integriteit onder concurrency: partiële unieke index
     `@@index([vehicleId, ruleId])` → unieke deelindex op
     `(vehicle_id, rule_id) WHERE status IN ('new','under_review')`, zodat
     dubbele events op DB-niveau onmogelijk worden (P2002 → bestaande rij
     hergebruiken).
4. **`PATCH`-regels op orde (C-04, C-08):** `conditions` toevoegen aan de
   allowed-lijst én het hele body valideren met een Zod-`rulePatchSchema`
   (zelfde stijl als `ruleCreateSchema` in `src/app/api/rules/route.ts`);
   condities vervangen in een transactie
   (`deleteMany` + `create`). UI-melding "opgeslagen" wordt dan waar.
5. **Duur/achtereenvolging (C-05):** als de velden blijven bestaan, implementeer
   ze: eis dat de conditie `durationSec` seconden achtereen of `consecutive`
   opeenvolgende punten geldt. Praktische route: houd per (rule, vehicle) een
   kleine in-memory "open overschrijding"-state (begin-tijd + teller) in
   `src/lib/rules/events.ts`, sluit die bij niet-voldoen; zo blijft de engine
   puur. Alternatief zonder state: aggregeer in de DB
   (`count(*)` van punten boven drempel in venster) — zwaarder, maar overleeft
   herstarten.

### 3.4 Geofence-detectie (C-07, B-03)

Breng de twee paden samen: één `detectGeofenceTransition(prev, next, fences)`
in `src/lib/geofence-notify.ts` dat (a) de richting bepaalt,
(b) de status per voertuig persisteert (nieuw klein model
`VehicleGeofenceState { vehicleId, geofenceId, inside, updatedAt }` of kolom op
`IngestSource`) en (c) zowel de regel-engine (`enters/leaves_geofence`) als de
melding voedt. Persistente state maakt de detectie bovendien bestand tegen
out-order punten (B-03): een oudere `sampledAt` wordt dan genegeerd in plaats
van als overgang gelezen. Pas `pointInPolygon` uit `src/lib/geofence-notify.ts`
en `src/lib/rules/engine.ts` samen (nu twee kopieën van dezelfde ray-casting).
Drempel voor zwaardere tech: bij >100 geofences of >500 actieve voertuigen
overstappen op `@turf/booleanPointInPolygon` (zelfde API, geteste randgevallen)
of PostGIS (`geography` + GIST-index) — nu overbodig.

### 3.5 Jobs & retentie (F-01…F-03, E-04, E-05)

1. **Retentie als expliciete policy-lijst.** In `src/lib/jobs/retention.ts`
   een rij van opruimacties maken: `Session` (verlopen), `Notification`
   (gelezen ouder dan X / alles ouder dan Y), `JobRun` (ouder dan 90 d),
   `AuditLog` (ouder dan `auditRetentionDays` — pas ná H-01, want anders wist
   je bewijs zonder leeslaag), uploads zonder `Document`-rij, prullenbak-records
   ouder dan N dagen (alleen na expliciete instelling). Elke actie eigen
   teller in `JobRun.result`, zodat je in de developer-pagina ziet wat er is
   weggegaan.
2. **Slots herstellen i.p.v. overslaan (F-02).** In
   `src/lib/jobs/runner.ts::runDueJobs` bij unieke constraint de bestaande rij
   lezen: `status == "failed"` of (`status == "running"` en `startedAt` ouder
   dan bv. 15 min) → rij resetten naar `running` en alsnog uitvoeren. Het
   idempotentie-contract blijft intact (data-niveaulaag), het slot wordt alleen
   opnieuw beproefd.
3. **Runner-hygiëne (F-03):** `isRunning`-vlag rond `runOnce`
   (`scripts/jobs.ts`) zodat ticks niet overlappen; in `runRetentionSlot`
   alleen bij P2002 ("al gedraaid") skippen en andere fouten doorzetten zodat
   de teller `failed` wordt.
4. **Locatiecontrole eerlijker (E-04, E-05):** drie statussen in
   `TaskValidation.lastResult`: `ok | violated | unknown`; "geen punt in venster"
   wordt `unknown` en meldt alleen als de laatst bekende positie óók buiten de
   radius was. Zet `checkedAt` en `violatedNotifiedAt` in één transactie met de
   melding (of meld eerst, marqueer daarna in dezelfde `transaction`), zodat
   crash-gedrag bepaalt: liever één dubbele melding dan een gemiste. Voeg in de
   takenlijst een badge toe voor `geocodeStatus != "valid"` (E-05).
5. **Taken-statemachine (E-02):** een `ALLOWED_TRANSITIONS`-map in
   `src/app/api/tasks/[id]/route.ts`
   (`open ↔ in_progress → done`, `overdue → open/in_progress`, elk →
   `cancelled`) en Zod-validatie inclusief `assigneeId`-bestaan-check
   (400 i.p.v. 500). `dueDate`-fix (E-01): date-only omzetten naar
   **einde-dag in de Settings-tijdzone** (gebruik `zonedToInstant()` uit
   `src/lib/jobs/schedule.ts`, dat al DST-veilig is) vóór opslaan.

### 3.6 Realtime & notificaties (G-01…G-03, D-01…D-03)

1. **SSE als primaire meldingenkanaal:** `publishVehiclePosition` uitbreiden
   naar een generiek `publish({ type, … })` in `src/lib/realtime.ts` en vanuit
   `createNotifications`/`checkGeofenceTransitions` ook een
   `notification`-event sturen. De bel en de toast-stack in
   `src/app/app/(fleet)/layout.tsx` en `src/components/toast-stack.tsx` worden
   dan abonnee i.p.v. poller (10 s → alleen fallback bij `!connected`). Ook
   `unreadCount` gaat mee in het event, zodat de teller direct klopt.
2. **Resume + snapshot:** geef elke SSE-regel een `id:` (monotone
   teller of ISO-tijd) en stuur bij connect één `snapshot`-event met de
   actuele posities (uit dezelfde query als `/api/ingest/sources`). De client
   kan daarmee direct renderen en `Last-Event-ID` meesturen.
3. **Eén verzendlaag voor meldingen (D-01):** een
   `src/lib/notify/dispatch.ts` die `Notification`-rijen aanmaakt *en* kanaal-
   rijen (`email`, `webhook`, later `push`) met status `pending/sent/failed`;
   een job (`notification-dispatch`, patroon G5) verstuurt met retry en
   backoff. Zo wordt "vuur-en-vergeet" vervangen door een mini-queue met
   zichtbaarheid in `JobRun`.
4. **Dedupe + retentie (D-03):** `dedupeKey` (bv. `event:<id>` of
   `geofence:<fence>:<vehicle>:<hour>`) met unieke constraint, plus een
   retentie-actie uit 3.5.1.
5. **Schaal-drempel vastleggen (G-03):** zet in
   `docs/architecture/CODEBASE_GUIDE.md` §K een expliciete voorwaarde:
   "bij een tweede web-proces → Redis pub/sub of Postgres `LISTEN/NOTIFY` in
   `src/lib/realtime.ts`; nginx-upstream uitbreiden naar `127.0.0.1:3000
   127.0.0.1:3001`". Zo breekt niemand het stil.

### 3.7 API-kwaliteit, rapporten & audit (H-01, H-02, I-01…I-03, J-01, J-02)

1. **Audit leesbaar maken (H-01):** `GET /api/audit` (admin-only, Zod-filters
   `action/targetType/actor/from/to`, cursor-paginatie) plus een klein
   audit-tabblad op de instellingen- of gebruikerspagina. Daarna pas
   retentie instellen.
2. **Audit-dekking aanvullen (H-02):** `person.updated`, `vehicle.updated`,
   `key.created/key.revoked`, `auth.logout`, `user.role_changed` toevoegen —
   het patroon (`logAudit(...)`) bestaat al in elke route.
3. **Rapporten (I-01):** `availability` → één `groupBy` op `sourceId` met
   `count` in plaats van een teller per rij; `build()`-functies laten
   teruggeven via een async-generator of `limit`-parameter en de CSV met
   `csv-stringify` streamen (`Content-Type: text/csv` + chunked). Eerste
   stap: een harde rijlimiet met een waarschuwing in de CSV-header.
4. **Eén statusbron (I-02):** de invoer voor statusberekening centraliseren in
   `src/lib/tracking-state.ts` (functie `lastDataAt(source, device)` die het
   maximum neemt) en die gebruiken in `/api/overview`, `/api/ingest/sources`,
   `/api/vehicles` en het SSE-payload. Kies expliciet één drempelset per
   *type* bron (app vs hardware) en documenteer die naast `FRESH_*` in
   `src/lib/config.ts`.
5. **Overview-aggregatie (I-03):** `count` met filters in SQL (Prisma
   `count`/`groupBy`) in plaats van alle rijen selecteren en in JS filteren.
6. **Tenancy uitbreiden (J-01):** `ownerUserId` toevoegen aan `Person`,
   `Geofence` en `Rule` (additieve migratie, backfill = huidige creator/admin),
   met filters in de lijstroutes en `findOwned…`-helpers in
   `src/lib/api-helpers.ts`. Dit is ook de basis voor meerdere organisaties
   later; begin klein: alleen *zichtbaarheid/beeindiging*, geen
   koppelvlakwijzigingen.
7. **Kleine fix (J-02):** `where.vehicleId` samenvoegen met de filter uit de
   querystring (intersectie i.p.v. overschrijven).

### 3.8 Test- & observability-aanpak (voor alle bovenstaande)

1. **Unit-tests naast de script-tests.** Het project heeft alleen
   script-gebaseerde integration-tests (`scripts/test-*.mts`, server nodig).
   Voor engine-, schedule- en retentie-logica is `vitest` (dev-dependency)
   de goedkoopste manier om regressies te vangen; de bestaande
   `assert(cond, "melding")`-stijl vertaalt direct. Begin met de
   operator-matrix (3.3.1) en de dueDate-tijdzone-casus (E-01).
2. **Domeinmetrics.** `src/lib/server-metrics.ts` meet host en requests; voeg
   tellers toe die over de architectuur iets zeggen: `ingest accepted /
   duplicates / errors / noFix`, actieve SSE-verbindingen, diepte van de
   ingest-queue, `rule evaluations/s`, laatste `JobRun`-status per job. Die
   horen in `/api/dev/overview` zodat je vóór een incident ziet dat de
   resend-druk oploopt.
3. **Contract-tests voor de ingest-API.** `scripts/test-dedupe.mjs` en
   `test-ingest-edge.mjs` uitbreiden met: app-pad idempotentie (B-02),
   out-of-order frame (B-03), gelijktijdige auto-registratie (B-05).

### 3.9 Bibliotheken/tools: waar wel, waar niet

| Situatie | Voorstel | Waarom / drempel |
|---|---|---|
| Concurrentie begrenzen | `p-limit` (of eigen semafore) | Kleine, transparante dependency; eigen versie is ~15 regels |
| Datums/tijdzones | Blijf bij de huidige `zonedToInstant`/`localDateKey` in `src/lib/jobs/schedule.ts`; overweeg `luxon` alleen als er meer TZ-reekenwerk komt (bijv. rapporten over meerdere zones) | Huidige 2-pass DST-aanpak is correct en bewezen door `test-jobs.mts` |
| Geofence-bepaling | Blijf bij ray-casting tot >100 fences; daarna `@turf/booleanPointInPolygon` of PostGIS | Nu geen extra afhankelijkheid; PostGIS = migratie + DB-extensie op de VPS |
| CSV-export | `csv-stringify` (streaming) | Voorkomt geheugenpiek; rijlimiet nu al een tussenstap |
| Taak-/melding-queue | Eerst DB-gebaseerde status-tabel + job (patroon G5); **BullMQ/Redis pas bij** multi-instance of >~50 berichten/s | Nu te zwaar; de systemd-single-node inrichting leent zich niet voor een extra dienst |
| HTTP-client/server | Blijf bij Next.js route-handlers + Zod; geen ORM-wissel | Prisma dekt alles; wissel kost veel zonder winst |
| Foutlogboek | Huidige `logger.ts` (JSON + ring) is prima; uitbreiden met de domeinmetrics uit 3.8.2 | — |

---

## 4. Feature-voorstellen

### Tabel-overzicht

| # | Feature | Moeie | Kern-afhankelijkheid | Breidt uit |
|---|---|---|---|---|
| 1 | Voertuig-statussen (operationele levenscyclus) | **S/M** | migratie `IngestSource` | `prisma/schema.prisma`, `src/app/api/vehicles/*`, `src/lib/map-data.ts` |
| 2 | Onderhoudstrackers (km + tijd + APK) | **M** | job-patroon G5 | `src/lib/jobs/runner.ts`, nieuw model, voertuig-detail |
| 3 | Ritdetectie & automatische ritten | **L** | retentie-/indexbasis | `src/lib/distance.ts`, ingest-routes, nieuw `Trip`-model, `src/app/api/reports/route.ts` |
| 4 | Brandstof-/verbruikstracking (IO + tankbeurten) | **S/M** | `IngestPoint.ioData` (bestaat al) | `src/lib/rules/engine.ts`, nieuw `FuelEntry`, rapporten |
| 5 | Chauffierapportages & scorecards | **M** | `VehiclePerson` + events | `src/app/api/vehicle-persons/route.ts`, `src/app/api/reports/route.ts` |
| 6 | Meldcentrale-koppeling (e-mail/webhook + escalatie) | **M** | dispatch-laag (§3.6.3) | `prisma/schema.prisma` (enum), `src/lib/rules/events.ts`, `src/lib/jobs/*` |
| 7 | Mobile push (Web Push) | **M** | HTTPS + VAPID | `public/`, `src/app/app/(fleet)/layout.tsx`, `src/lib/realtime.ts` |
| 8 | Offline-fallback & bulk-ingest voor de app | **M** (server) / **L** (app) | idempotentie B-02 | `src/app/api/ingest/route.ts`, `src/proxy.ts`, `android-location-agent/` |
| 9 | Publieke API v1 voor derden | **L** | API-key-model + scopes | `src/lib/api-keys.ts`, `src/proxy.ts`, nieuw `src/app/api/v1/*` |
| 10 | Rapportplanning & automatische versturing | **M** | e-mailkanaal (6) | `src/app/api/reports/route.ts`, `src/lib/jobs/runner.ts` |
| 11 | Teltonika uitgaande commando's (DOUT1, status) | **L** | `teltonika/server.mjs` + protocoltests | `teltonika/server.mjs`, nieuw `/api/trackers/[id]/command` |
| 12 | Meldingen-inbox 2.0 (voorkeuren, dedupe, archief) | **S/M** | SSE-uitbreiding (§3.6.1) | `src/app/api/notifications/route.ts`, `layout.tsx`, retentie |
| 13 | Kenteken-gegevens ophalen (RDW Open Data) | **M** | publieke RDW-API, geocode-proxy-patroon | nieuw `src/lib/rdw.ts`, `src/app/api/vehicles/rdw/route.ts`, voertuig-formulieren |
| 14 | Dagelijkse APK-check op vast uur (auto voor auto) | **M** | 4.13 (APK-datum) + job-slot-patroon | `prisma/schema.prisma` (`apkExpiresAt`), nieuw `src/lib/jobs/apk-check.ts`, `scripts/jobs.ts`, `/api/settings` |

### 4.1 Voertuig-statussen (operationele levenscyclus)

- **Omschrijving:** naast de huidige signaalstatus (`recent/stale/offline/no_fix`
  uit `src/lib/tracking-state.ts`) een *operationele* status per voertuig:
  `in_bedrijf · onderhoud · stilgezet · afgeschreven · beschikbaar voor
  verhuur`. Instellen op het voertuig (knop op voertuig-detail), filterbaar in
  de lijst en kaart, zichtbaar in rapporten; standaard `in_bedrijf`.
- **Waarom waardevol:** het onderscheidt "ligt stil omdat het kapot is" van
  "ligt stil omdat het geparkeerd is" — precies wat een vlootbeheerder als
  eerste wil zien en wat nu alleen uit `isActive` (aan/uit) en events moet
  worden afgeleid. Het is ook de basis voor onderhoud (2) en beschikbaarheid in
  rapporten.
- **Moeite:** S/M (enum + CRUD-veld + filter + weergave; geen nieuwe logica).
- **Afhankelijkheden:** additieve migratie; bestaande voertuigen backfillen naar
  `in_bedrijf`; SSE-payload uitbreiden zodat de kaartlijst meebeweegt.
- **Uit te breiden code:** `prisma/schema.prisma` (nieuw enum
  `OperationalStatus` + veld op `IngestSource`),
  `src/app/api/vehicles/route.ts` (GET-filter `?status=`), 
  `src/app/api/vehicles/[id]/route.ts` (PATCH), 
  `src/app/app/(fleet)/vehicles/page.tsx` (filter + badge),
  `src/lib/map-data.ts::toMapVehicles`, `src/components/tracking-map.tsx`
  (marker-styling), `src/app/api/reports/route.ts` (kolom in `activity`).

### 4.2 Onderhoudstrackers

- **Omschrijving:** per voertuig onderhoudsregels ("oliewissel elke 15.000 km
  of 12 maanden", "APK vóór 2027-03-01"), berekend uit `currentKm`/
  `totalDistanceKm` (bestaan al) en de datum; de job markeert naderend/overdue
  en maakt automatisch een `Task` aan (zelfde patroon als
  `rule.createTask` in `src/lib/rules/events.ts`). Voertuig-detail toont een
  onderhoudstijdlijn.
- **Waarom waardevol:** hét onderscheidende feature van fleet-platforms; het
  benutte data (km-standen) wordt al verzameld en is nu alleen zichtbaar als
  een rapport. Voorkomt schade en maakt de km-stand functioneel.
- **Moeite:** M (nieuw model + job + detail-UI; berekening is eenvoudig).
- **Afhankelijkheden:** betrouwbare km-stand (let op B-03: out-of-order
  frames mogen de stand niet terugzetten); taak-toewijzing bestaat al.
- **Uit te breiden code:** `prisma/schema.prisma` (model
  `MaintenanceSchedule { vehicleId, type, intervalKm?, intervalDays?,
  nextDueKm, nextDueAt, lastDoneAt }`), nieuw
  `src/lib/jobs/maintenance-check.ts` + registratie in
  `src/lib/jobs/runner.ts` + slot in `scripts/jobs.ts`,
  `src/app/app/(fleet)/vehicles/[id]/page.tsx` (tijdlijn + formulier),
  `src/app/api/vehicles/[id]/route.ts` (subresource), `logAudit`.

### 4.3 Ritdetectie & automatische ritten

- **Omschrijving:** segmenteer de GPS-stroom in ritten: start bij beweging
  (`MIN_MOVEMENT_M`), einde na X minuten stilstand (`MAX_TIME_GAP_S`), pauze
  bij grote sprongen (`MAX_GAP_M` — de constanten staan al in
  `src/lib/distance.ts`). Sla `Trip { vehicleId, startedAt, endedAt,
  distanceM, durationS, maxSpeedKmh, start/end-locatie, start/end-geofence }`
  op; toon rittenlijst per voertuig op de kaart/history en voeg een
  rapporttype `trips` toe.
- **Waarom waardevol:** ritten zijn de eenheid waarmee klanten rekenen
  (declaratie, kilometervergoeding, rit naar klant). Nu is er alleen een
  cumulatieve km-stand; met ritten wordt history, rapportage en chauffier-
  analyse (5) mogelijk.
- **Moeite:** L (state-machine over de puntenstroom + nieuw model + rapport +
  UI; het moeilijke deel is omgaan met ontbrekende/uit-order punten).
- **Afhankelijkheden:** retentie van 90 dagen op punten (draagvlak: ritten
  ouder dan dat verdwijnen — communiceer in de UI); index
  `@@index([sourceId, sampledAt])` bestaat al; beter na B-03 (sampledAt-guards).
- **Uit te breiden code:** nieuw `Trip`-model + `@@index([vehicleId,
  startedAt])`, detectie in `src/lib/tracking-state.ts` of nieuw
  `src/lib/trips/detect.ts` aangeroepen uit de ingest-paden
  (`src/app/api/ingest/teltonika/route.ts`, `src/app/api/ingest/route.ts`) of
  als job (betrouwbaarder tegen herstarten: `src/lib/jobs/trip-check.ts`),
  `src/app/api/reports/route.ts` (nieuw type), 
  `src/app/app/(fleet)/history`-weergave / `src/components/history-panel.tsx`.

### 4.4 Brandstof-/verbruikstracking

- **Omschrijving:** twee sporen: (a) *automatisch* — brandstof-IO-elementen van
  de FMC920 (die al als `ioData` in `IngestPoint` worden bewaard,
  `prisma/schema.prisma:443`) tonen als verbruiksgrafiek en als nieuw
  regeltype "snelle daling brandstof" (diefstalalert); (b) *handmatig* —
  tankbeurten registreren (`FuelEntry { vehicleId, liters, price, km, at }`)
  zodat verbruik per 100 km en brandstofkosten per rit/maand kloppen.
- **Waarom waardevol:** brandstof is de grootste kostenpost van een vloot; het
  data-pad bestaat grotendeels (IO-elementen worden opgeslagen maar nergens
  getoond of geëvalueerd).
- **Moeite:** S/M voor het handmatige spoor; M/L voor de IO-normalisatie
  (IO-ID's variëren per device-configuratie → mapping-configuratie nodig).
- **Afhankelijkheden:** device-configuratie van de FMC920 (zie
  `docs/hardware/`), regel-engine-uitbreiding (G4 in de CODEBASE_GUIDE),
  ritdetectie voor "per rit"-cijfers (3).
- **Uit te breiden code:** `prisma/schema.prisma` (`FuelEntry`,
  eventueel `ioData`-mapping in `GpsDevice.metadata`),
  `src/lib/rules/engine.ts` (nieuw `RuleFieldType` + migratie, patroon G4),
  `src/app/api/trackers/[id]/route.ts` of tracker-detail
  (`src/components/trackers/tracker-detail.tsx`) voor IO-weergave,
  `src/app/api/reports/route.ts` (nieuw type), tankbeurt-CRUD naast
  `/api/vehicles/[id]`.

### 4.5 Chauffierapportages & scorecards

- **Omschrijving:** koppel een `Person` als bestuurder aan een voertuig (de
  koppeling `VehiclePerson` bestaat al) en maak per chauffeur een scorecard:
  gereden afstand/ritten (uit 3), snelheids- en geofence-events per
  rijtuig, taken-afhandeling (`Task.assigneeId` bestaat al), en een
  eindscore met vergelijking binnen de vloot. Nieuw rapporttype `drivers`.
- **Waarom waardevol:** maakt events *bespreekbaar* met chauffeurs in plaats
  van alleen te registreren; geeft de taken- en event-modules een tweede,
  menselijke bestemming en is verkooprelevant (gedragssturing).
- **Moeite:** M (aggregatie over bestaande tabellen + rapport + UI).
- **Afhankelijkheden:** ritdetectie (3) voor eerlijke afstand per chauffeur;
  betrouwbare koppeling (nu geen "chauffeur van deze rit"-historie — voeg
  `VehiclePerson.since` toe of leid af uit rit-overlap).
- **Uit te breiden code:** `src/app/api/vehicle-persons/route.ts`
  (koppeling + periode), `src/app/api/reports/route.ts` (type `drivers`),
  `src/app/app/(fleet)/reports/page.tsx` (`REPORT_TYPES`),
  events-aggregatie in dezelfde route, `src/app/app/(fleet)/persons/page.tsx`
  (scorecard-weergave).

### 4.6 Meldcentrale-koppeling (e-mail/webhook + escalatie)

- **Omschrijving:** breek de `NotificationChannel`-enum open (`in_app`,
  `email`, `webhook`, later `push`) en bouw één dispatch-laag (§3.6.3) met
  retry. Per regel/geofence/taak kies je kanalen; escalatieregel: "critical
  → e-mail aan alle admins direct, na 15 min zonder erkenning → webhook naar
  het meldsysteem". Instellingen voor SMTP/webhook-URL via
  `/api/settings` (admin).
- **Waarom waardevol:** zonder bereik buiten de browser zijn "alerts" geen
  meldcentrale; precies het verschil tussen een dashboard en een
  bewakingssysteem. Dekking van D-01.
- **Moeite:** M (dispatch + job + settings; de product-integratie zelf is
  config-werk).
- **Afhankelijkheden:** SMTP-credentials in `.env` (server-side), job-runner
  (patroon G5), webhook-uitvoer met timeout + signature (HMAC) voor
  betrouwbaarheid.
- **Uit te breiden code:** `prisma/schema.prisma` (enum uitbreiden +
  `NotificationChannelDelivery`-model), `src/lib/rules/events.ts::createNotifications`,
  `src/lib/geofence-notify.ts`, `src/lib/jobs/deadline-check.ts`,
  `src/lib/jobs/location-check.ts` → allemaal via één `src/lib/notify/dispatch.ts`;
  `src/app/api/settings/route.ts` (whitelist uitbreiden), nieuwe job
  `src/lib/jobs/notification-dispatch.ts`.

### 4.7 Mobile push (Web Push)

- **Omschrijving:** service-worker met Web Push (VAPID) zodat meldingen ook
  bereikbaar zijn als de tab dicht is; subscription per gebruiker/device
  (`PushSubscription`-model), unsubscribe bij logout. Bestaande bel/toast
  blijft voor open tab.
- **Waarom waardevol:** dekking op mobiel zonder app-store (de app is nog
  in ontwikkeling, `android-location-agent/`), en het maakt de
  in-app-notificatie compleet.
- **Moeite:** M (SW + VAPID-sleutels + submodel + koppeling aan dispatch).
- **Afhankelijkheden:** HTTPS (aanwezig op de VPS), `NEXT_PUBLIC_*`-key voor
  de client, browser-ondersteuning (fallback op e-mail uit 6).
- **Uit te breiden code:** nieuw `src/app/api/push/*` (subscribe/unsubscribe),
  `public/sw.js` + registratie in `src/app/app/(fleet)/layout.tsx`,
  `src/lib/notify/dispatch.ts` (kanaal `push`), `src/lib/db.ts`-schema voor
  subscriptions, `src/proxy.ts` (`isPublic` voor de SW-bestanden valt mee:
  ze zijn statisch).

### 4.8 Offline-fallback & bulk-ingest voor de app

- **Omschrijving:** de mobiele app bewaart punten offline en stuurt ze in één
  bulk zodra er weer verbinding is; server-side krijgt `/api/ingest` een
  `points: [...]`-variant met idempotentie per punt (content-hash of
  `deviceId + seq`) en een `sampledAt`-garantie (oudere punten mogen de
  actuele positie niet overschrijven). In-app zichtbaar: "N punten wachten op
  verzending".
- **Waarom waardevol:** dekt de reële dekkingsslagen van een tracker-app in
  stallingen/tunnels; voorkomt dat data verloren gaat én dat de km-stand
  vertekent (B-02/B-03 zijn precies de kanttekeningen hiervan).
- **Moeite:** M voor de server (bulk-endpoint + hash + guards), L voor de
  Kotlin-app (aparte repo).
- **Afhankelijkheden:** idempotentie-fix B-02 (eerst!); sampledAt-guards
  B-03; rate-limits moeten bulk meerekenen (nu per zending).
- **Uit te breiden code:** `src/app/api/ingest/route.ts` (bulk-variant),
  `src/lib/validation.ts` (`ingestLocationSchema` uitbreiden/`ingestBatchSchema`),
  `src/lib/tracker-identity.ts` (hash-functie delen), 
  `android-location-agent/` (offline-queue), `src/proxy.ts` (blijft publiek
  met key-auth), `scripts/test-ingest-edge.mjs` (contract-tests).

### 4.9 Publieke API v1 voor derden

- **Omschrijving:** een versioned `/api/v1` met API-keys die *scopes* hebben
  (`vehicles:read`, `trips:read`, `events:write`, `webhooks:manage`),
  cursor-paginatie, consistente foutvorm, rate-limit per key en een
  OpenAPI-documentatiepagina. Webhooks: derden ontvangen
  `vehicle.updated`/`event.created`-pull of push.
- **Waarom waardevol:** koppeling met boekhouding/TMS/meldcentrale van
  klanten is de meest genoemde wens in fleet-sales; het bestaande
  `ApiKey`-model (`gpta_`, SHA-256) en de default-deny proxy maken dit
  haalbaar zonder nieuwe auth.
- **Moeite:** L (routes + scopes + docs + versiebeleid), maar incrementeel
  te leveren (eerst read-only op voertuigen/events).
- **Afhankelijkheden:** `src/lib/api-keys.ts` (scopes-kolom + validatie),
  `src/proxy.ts` (expliciete publieke lijst voor `/api/v1/*` met key-auth in
  de handler), rate-limiter per key, audit voor key-gebruik.
- **Uit te breiden code:** `prisma/schema.prisma` (`ApiKey.scopes String[]`),
  `src/lib/api-keys.ts`, nieuw `src/app/api/v1/**` met gedeelde
  serializer-laag (bestaande routes serialiseren al consistent),
  `src/app/api/keys/route.ts` (scopes toekennen), nieuwe pagina
  `src/app/app/(fleet)/apikeys/page.tsx` (docs-link), `docs/` (OpenAPI).

### 4.10 Rapportplanning & automatische versturing

- **Omschrijving:** plan een rapport ("wekelijks vrijdag 17:00, type
  `distances`, naar drie e-mailadressen"), laat de job het CSV-bestand
  genereren, opslaan bij de entiteit (uploads/`Document`) en versturen; in de
  rapporten-pagina zie je de historie en kun je downloaden.
- **Waarom waardevol:** klanten willen cijfers *ontvangen*, niet zelf
  onthouden te exporteren; maakt het CSV-exportpad rendabel en levert bewijs
  (opgeslagen bestanden) voor declaraties.
- **Moeite:** M (afhankelijk van e-mailkanaal uit 6; rapport-refactor uit
  I-01 helpt).
- **Afhankelijkheden:** dispatch-laag (6), retentie op opgeslagen rapporten,
  refactoren van `src/app/api/reports/route.ts` naar herbruikbare
  `buildReport(type, from, to)` in `src/lib/reports/` (de huidige map met
  `build()`-functies verhuist ongewijzigd).
- **Uit te breiden code:** nieuw `ReportSchedule`-model, nieuwe job
  `src/lib/jobs/report-dispatch.ts` + registratie in
  `src/lib/jobs/runner.ts`, `src/lib/reports/*` (extractie),
  `src/app/api/reports/route.ts` (planning-CRUD), 
  `src/app/app/(fleet)/reports/page.tsx` (tab "Gepland").

### 4.11 Teltonika uitgaande commando's (DOUT1, status, configuratie)

- **Omschrijving:** vanuit de tracker-detailpagina een commando sturen naar
  de FMC920 (DOUT1-puls voor de sleutel, status/vermogen opvragen, GPRS-
  herstart), via de bestaande TCP-listener: `teltonika/server.mjs` krijgt een
  commando-queue per actieve IMEI die het Teltonika-commandoprotocol
  (0x05/0x06-frames) in de socket schrijft; de web-app POST naar een
  nieuw `/api/trackers/[id]/command` met audit.
- **Waarom waardevol:** dit is expliciet als GAP-1 genoteerd in
  `docs/STATUS.md` (taak 11) en het is het verschil tussen "zien waar de auto
  staat" en "kunnen ingrijpen"; ook de basis voor diefstalrespons.
- **Moeite:** L (protocol in de listener + betrouwbare koppeling aan de
  actieve verbinding + tests).
- **Afhankelijkheden:** de listener draait als apart proces (`gps-tcp`,
  systemd) — het commando-pad moet die kant op (loopback-HTTP naar
  `GPS_HTTP_PORT` of een gedeeld bestand/DB-wachtrij); bestaande
  protocoltests (`scripts/test-tcp-protocol.mjs`, `teltonika/selftest.mjs`)
  als basis; alleen uitvoeren op `verified`-apparaten met actieve socket.
- **Uit te breiden code:** `teltonika/server.mjs` (commandoqueue +
  status-endpoint), `src/app/api/gps-server-config/route.ts` (bestaande
  loopback-kanaal-patroon), nieuw `src/app/api/trackers/[id]/command/route.ts`,
  `src/components/trackers/tracker-detail.tsx` (knop + resultaat),
  `logAudit` (`tracker.command`), `scripts/test-tcp-protocol.mjs`.

### 4.12 Meldingen-inbox 2.0 (voorkeuren, dedupe, archief)

- **Omschrijving:** een echte inbox-pagina: filteren op severity/type/voertuig,
  bulk "gelezen", archief met zoekopdracht, per-gebruiker voorkeuren
  (welke regeltypen pushen, stil-uren voor info-meldingen) en een
  `dedupeKey` zodat identieke meldingen samenkomen ("3× zelfde overtreding in
  10 min" → één rij met teller).
- **Waarom waardevol:** nu is er alleen een bel-dropdown; zonder voorkeuren en
  dedupe raken gebruikers gewend aan ruis en negeren ze ook de echte
  meldingen. Verlaagt de druk op D-02/D-03.
- **Moeite:** S/M (CRUD + UI + dedupe-sleutel; geen nieuwe infrastructuur).
- **Afhankelijkheden:** SSE-uitbreiding voor directe updates (§3.6.1),
  retentiebeleid (3.5.1), dispatch-laag (6) voor kanaalvoorkeuren.
- **Uit te breiden code:** `src/app/api/notifications/route.ts` (filters,
  archief, voorkeuren), `prisma/schema.prisma` (`dedupeKey` uniek +
  `NotificationPreference`), `src/app/app/(fleet)/layout.tsx` (bel → link naar
  pagina), nieuwe pagina `src/app/app/(fleet)/notifications/page.tsx` +
  `NAV_ITEMS` in `src/app/app/(fleet)/layout.tsx`,
  `src/lib/rules/events.ts::createNotifications` (dedupe).

### 4.13 Kenteken-gegevens ophalen (RDW Open Data)

- **Omschrijving:** auto-gegevens hoeven **niet** automatisch gevuld te worden
  — de beheerder kan ze op kenteken ophalen: een knop "Gegevens ophalen bij
  kenteken" in het voertuig-aanmaak/-detailformulier haalt merk, type,
  brandstof, toelating en APK-vervaldatum op via de publieke **RDW Open
  Data**-API en stelt de velden voor vóór opslaan (nooit stilzwijgend
  overschrijven — handmatig ingevulde waarden blijven leidend).
- **Waarom waardevol:** het kenteken is de enige sleutel die een klant betrouwbaar
  heeft; dit scheelt invoerfouten, levert brandstof/voertuigtype gratis en is
  de betrouwbare bron voor de APK-check (4.14).
- **Moeite:** M (server-proxy + kentekenvalidatie + voorstel-UI; publieke API
  zonder key).
- **Afhankelijkheden:** RDW Open Data (`opendata.rdw.nl`), rate-limit/timeout-
  patroon uit `src/lib/geocode.ts` hergebruiken, NL-kentekenformaat-validatie.
- **Uit te breiden code:** nieuw `src/lib/rdw.ts` + `src/app/api/vehicles/rdw/route.ts`,
  `src/app/app/(fleet)/vehicles/page.tsx` en `vehicles/[id]/page.tsx` (knop +
  voorstel-dialog), `prisma/schema.prisma` (velden `apkExpiresAt`, `fuelType`
  op `IngestSource` — additieve migratie + backfill uit de API bij ophalen).

### 4.14 Dagelijkse APK-check op vast uur (auto voor auto)

- **Omschrijving:** elke dag op een **configureerbaar uur** (Instellingen,
  standaard 07:00 Europe/Amsterdam) loopt een job het wagenpark **in volgorde,
  auto voor auto** na: is de APK vervallen of nadert hij binnen X dagen?
  De APK-datum komt uit 4.13 (ophalen bij kenteken) of uit het handmatige
  veld. Per voertuig met een APK die "in de maand is" → **melding** (in-app,
  later het kanaal uit 6) en optioneel een taak; idempotent per dag
  (slot-key patroon uit `scripts/jobs.ts`) zodat een voertuig maar één keer
  per dag meldt en de volgorde bepaald is (order by kenteken/naam).
- **Waarom waardevol:** de APK is een wettelijke verplichting met hoge
  boetes — precies het type melding waar een vlootbeheerder op zit te wachten
  en waarvoor mensen nu een spreadsheet bijhouden. Combineert met 4.2
  (onderhoudstrackers) tot één "voertuig is aan de beurt"-signaal.
- **Moeite:** M (job + datumbron + settings-uur + melding; deels overlapt met 4.2).
- **Afhankelijkheden:** 4.13 of handmatig `apkExpiresAt`; job-runner met
  vast-uur-slot; Instellingen (uur + drempel-dagen).
- **Uit te breiden code:** `prisma/schema.prisma` (`IngestSource.apkExpiresAt`),
  nieuw `src/lib/jobs/apk-check.ts` + registratie in `src/lib/jobs/runner.ts`
  + slot in `scripts/jobs.ts` (vast uur i.p.v. interval), `src/app/api/settings/route.ts`
  (`apkCheckHour`, `apkWarnDays`), notificatie via `src/lib/rules/events.ts`
  of de dispatch-laag (6), meldingstekst met kenteken + vervaldatum.

---

## 5. Bijlage

### 5.1 Gelezen bronnen (selectie)

`prisma/schema.prisma` · `scripts/jobs.ts` · `teltonika/server.mjs` ·
`src/proxy.ts` · `src/lib/{auth-session,api-helpers,api-keys,rate-limit,audit,
logger,config,distance,tracking-state,realtime,use-realtime,use-map-data,
geofence-notify,two-fa,tracker-identity}.ts` ·
`src/lib/rules/{engine,events}.ts` · `src/lib/jobs/{runner,schedule,
deadline-check,location-check,retention}.ts` ·
`src/app/api/{ingest,ingest/teltonika,stream,auth/login,auth/2fa/verify,
notifications,tasks,tasks/[id],trash,reports,events,events/[id],overview,
vehicles,vehicles/[id],persons/[id],users,rules,rules/[id],keys,keys/[id],
ingest/sources}/route.ts` · `src/app/app/(fleet)/{rules,tasks}/page.tsx` ·
`src/components/{toast-stack,tracking-map}.tsx` (selectief) ·
`deploy/systemd/*.service` · `deploy/nginx/gps-web.conf` ·
`docs/STATUS.md` · `docs/architecture/CODEBASE_GUIDE.md` ·
`docs/audits/CODE-REVIEW-2026-11-19.md`.

### 5.2 Aannames & grenzen

- **Niet gelezen:** `android-location-agent/` (Kotlin, aparte codebase),
  `docs/Software-Dev-Space/` (verboden zonder toestemming), PDF's/DOCX.
- **Aanname:** één VPS, één web-proces (`gps-web`), één listener (`gps-tcp`),
  één job-daemon (`gps-jobs`) — zoals vastgelegd in `deploy/systemd/`. Alle
  schaalbaarheids-observaties gaan daarvan uit.
- **Regel-operators:** de bevindingen C-01/C-02 zijn uit de code afgeleid
  (geen case in `evaluateCondition`, onbereikbare fallback, truthiness-checks);
  een expliciete productbeslissing "deze operators zijn niet gepland" maakt
  ervan een *documentatie/UI-* in plaats van een logica-bug — in beide
  gevallen is actie nodig (implementeren óf verwijderen uit UI + Zod-enum).
- **E-01 (dueDate)** is berekend vanuit de huidige codepaden
  (`<input type="date>` → string → `new Date(...)` → UTC-middernacht); als de
  UI ooit eind-dag meestuurt, verdwijnt de impact — controleer dat bij de fix.

### 5.3 Overzicht tellingen

| Categorie | Aantal |
|---|---|
| Bevindingen totaal | **40** |
| waarvan P1 / P2 / P3 | **9 / 22 / 9** |
| Verbeterthema's (§3) | 9 |
| Feature-voorstellen | **12** (S/M: 4 · M: 5 · L: 3) |
