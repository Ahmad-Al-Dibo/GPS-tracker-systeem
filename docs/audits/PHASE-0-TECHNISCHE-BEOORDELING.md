# Phase 0 — Technische beoordeling & implementatieplanning

Datum: 2026-11-20 · Status: **AFGEROND**
Basis: volledige repo-audit, 3 diepgaande reviews (security, pipeline, frontend),
documentatie-audit met taakclassificatie, volledige test-suite gedraaid,
productiestatus geverifieerd (FMC920 live, 461+ punten).

---

## 1. Huidige staat — samenvatting

**Wat werkt (geverifieerd, niet aangenomen):**
- Volledige GPS-keten: FMC920 → TLS → nginx:5556 → `teltonika/server.mjs` → `/api/ingest/teltonika` → PostgreSQL → dashboard. Live, stabiel (1 record/10 s).
- Productie op Netcup VPS (`autosab.duckdns.org`): nginx TLS (LE, auto-renew), systemd (gps-web/gps-tcp/gps-jobs), ufw, DuckDNS-cron, backups (gefixte `backup.sh`).
- Test-suite: **7/9 groen** — `test:jobs` 28/28, `test:e2e` alle checks, `test:trash` 72/72, `test:locations` 59/59, `test:map` (Playwright) alle smokes; `typecheck` ✅ `lint` ✅.
- Auth-model (DB-sessies + API-keys + tracker-keys), soft-delete/prullenbak, audit-logs, regels-engine, taken/rapporten, locaties/routes-module, Android companion-app.

**Wat niet werkt / ontbreekt:**
- **2 falende test-suites** — test-drift, geen regressies: `test-trackers.mts` verwacht oud IngestSource-gedrag (nieuw model: GpsDevice-pending vóór koppeling); `test-trackers-ui.mts` selector-drift (`button.group`).
- **Navigatie kapot**: 9/15 pagina's onbereikbaar vanuit de UI (map, history, alerts, rules, tasks, reports, geofences, locations, apikeys).
- **Geen real-time**: alles polled (5–30 s); handmatig refresh nodig voor verse posities.
- **File-upload 100% greenfield**: geen multipart-handling, geen Document-model, geen storage.
- **Security-fixes uit CODE-REVIEW-2026-11-19 niet toegepast** (XFF-bypass, IDOR vehicleId, ACK-0-frames, rules-engine dode code, event-spam).
- **Documentatie**: 14 contradicties, 8 duplicaten, verkeerd gestempeelde plannen (02 "afgerond" terwijl niets gebouwd is).

## 2. Architectuurbeslissingen (genomen in deze fase)

| # | Beslissing | Motivering |
|---|---|---|
| A1 | **Real-time = SSE** (`GET /api/stream`), niet WebSocket | Éénrichtings push volstaat; SSE werkt door nginx-proxy zonder config-wijziging, automatische reconnect, geen nieuwe dependency. Ingest gebeurt in het Next.js-proces (gps-tcp doet HTTP POST) → **in-process EventEmitter volstaat**; geen Redis/Postgres-pubsub nodig tot multi-instance. |
| A2 | **SSE via bestaande choke point** `lib/use-map-data.ts` + polling als fallback | Één integratiepunt; alle consumers (dashboard, map, history) upgraden tegelijk. Fallback dekt reconnect-gaten. |
| A3 | **File-storage = lokale schijf** `/var/lib/gps-tracking/uploads` + Prisma `Document`-model (metadata) + auth-gecontroleerde serve-route | Single-server VPS; geen S3-nodig/dependency. Backups nemen uploads mee. Geen publieke URLs voor private documenten. |
| A4 | **Upload via `request.formData()`** (Next.js ingebouwd) | Geen multer/busboy-dependency nodig. |
| A5 | **Code-review-fixes vóór features** (P0 eerst) | XFF-bypass + IDOR + ACK-0 zijn actieve veiligheids-/dataverlies-issues; features bouwen op onveilige basis verergert de schuld. |
| A6 | **Test-drift repareren i.p.v. productielogica teruggedraaid** | Nieuw tracker-model (auto-registration + admin-verify) is bewust en in productie; tests bijwerken. |
| A7 | **Docs-structuur hervormen** volgens audit-voorstel; historie behouden in `archive/` | 1 bron per onderwerp; plannen verplaatsen bij afronding; "afgerond" alleen bij geverifieerd. |

## 3. Geprioriteerde implementatieplanning

### Phase 1 — Real-time GPS-updates (acceptatie: marker beweegt zonder refresh)
1. `src/lib/realtime.ts`: in-process emitter + per-tenant abonnementen (auth via sessie).
2. `GET /api/stream` (SSE): heartbeat, reconnect-vriendelijk, per-user filtering, rate-limit 1 update/s/client.
3. Publiceren in `/api/ingest` en `/api/ingest/teltonika` na succesvolle verwerking (alleen bij gewijzigde positie).
4. `use-map-data.ts`: SSE-abonnement + bestaande polling als fallback (interval langer zetten).
5. Puls-animatie op gewijzigde markers; "laatst gezien X s geleden" in de voertuiglijst.
6. Tests: e2e op `/api/stream`, multi-client, reconnect na netwerkgat.

### Phase 2 — Architectuur & codekwaliteit (parallel met Phase 1 mogelijk)
1. **Code-review-fixes (P0)**: XFF-rate-limit bypass (login/enroll), ownership-checks `vehicleId` (IDOR), null-owner guards, ACK-0-frame-loops (timestamp sanitizen, records skippen, zod clamp, IMEI 6–20), verify/revoke `revokedAt`-asymmetrie (heeft ons al gebeten!).
2. **P1**: rules-engine (`outside_hours`, 0-truthiness, geofence enter/exit of operators verwijderen), event-cooldown + `processStaleEvents`, `/api/gps` debug-endpoint opruimen.
3. **Test-suite herstellen**: `test-trackers.mts` naar nieuw model, `test-trackers-ui.mts` selectors; dan CI-klaar.
4. UX-fundament: navigatie compleet maken (9 weespagina's), `apiRequest` overal, statuslogica centraliseren (`tracking-state.ts` i.p.v. 3× hard-coded), loading-states vehicles/persons, foutafhandeling tasks/rules/reports/trash.
5. Indexes (`IngestSource [deletedAt, receivedAt]`, `[deletedAt, createdAt]`), N+1 ingest, trackers-filterpaginering.

### Phase 3 — Voertuigbeheer & file-upload
1. Prisma `Document`-model (entity-link, type, expiry) + migratie.
2. Upload-API (`/api/uploads` + entity-specifieke routes): formData, MIME/size-validatie (JPEG/PNG/WebP/PDF), opslag, metadata.
3. Serve-route met auth + range-support (PDF); delete; geen publieke URLs.
4. Reusable UI: dropzone, progress, previews, downloadlijst.
5. Voertuigfoto (dormant `iconUrl` gebruiken of vervangen), persoonsfoto, documenten (kentekenbewijs, APK, verzekering) + vervaldatum-alerts.

### Phase 4 — Dashboard & UX
1. Dashboard-KPI's via **bestaande `/api/overview`** (totaal/online/offline/moving/stationary, open events/taken, laatste updates) — API bestaat al, alleen UI.
2. Notificatie-bel via bestaande `/api/notifications`.
3. Voertuigdetail: foto, kaart met huidige positie, GPS-history-tab (trail-endpoint hergebruiken), taken tonen (API levert ze al), ontbrekende velden bewerkbaar.
4. Alerts: paginering, filters, NL-labels, kaart-link. History: datumkiezer.

### Phase 5 — Security & productiehardening
1. Resterende review-fixes: rate-limits op ingest/geocode, login timing-enumeratie, secrets-opruiming, nginx `limit_req`.
2. File-upload-security na-ijken (path traversal, MIME-sniffing, quota).
3. Rollen-gedrag per endpoint nalopen; logging-privacy; error-responses zonder internals.
4. Fouttolerantie: DB-outage, server-restart, dubbele/invalid GPS-berichten (deels gedekt door dedupe).
5. Backup-restore-drill + monitoring (`/api/health/ready`).

### Phase 6 — Documentatie & verificatie
1. Docs-herstructurering volgens audit (§d): `setup/`, `architecture/`, `operations/`, `hardware/`, `planning/`, `decisions/`, `reports/`, `audits/`, `archive/`.
2. 14 contradicties fixen (TLS-status, onboarding-flow, `.env.example` GPS_PUBLIC_*, plan-02 herstempleren, agent-commando.md herschrijven).
3. README + CODEBASE_GUIDE actualiseren (hardware-laag ontbreekt daar nu).
4. Volledige suite + productieverificatie; FMC920 ongewijzigd verifiëren.

## 4. Testresultaten (werkelijk uitgevoerd, 2026-11-20)

| Check | Commando | Resultaat |
|---|---|---|
| TypeScript | `npm run typecheck` | ✅ schoon |
| ESLint | `npm run lint` | ✅ schoon |
| Jobs | `npm run test:jobs` | ✅ 28/28 |
| API e2e | `npm run test:e2e` | ✅ alle checks |
| Trash | `npm run test:trash` | ✅ 72/72 |
| Locations | `npm run test:locations` | ✅ 59/59 |
| Map smoke | `npm run test:map` | ✅ alle smokes |
| Trackers | `npm run test:trackers` | ❌ test-drift (oud IngestSource-model) |
| Trackers UI | `npm run test:trackers-ui` | ❌ selector-drift (`button.group`) |
| Productie | VPS health + DB | ✅ FMC920 live, 461 punten, health ok |

## 5. Openstaande problemen (geërfd, gekend)

- Code-review P0/P1-fixes niet toegepast (actieve veiligheidsissues — zie CODE-REVIEW-2026-11-19.md).
- 2 test-suites rood (drift).
- Navigatie laat 9 pagina's zien via directe URL alleen.
- `/api/gps` onbegrensd debug-endpoint; `/api/overview` dead code (goed nieuws: bruikbaar voor Phase 4).
- Docs: 14 contradicties, 8 duplicaten, verkeerde status-stempels.
- RP002 financieel rapport **BLOCKED** op klant-input (3 aankoopbedragen).

## 6. Volgende fase

**Phase 1 (real-time) + Phase 2 stap 1 (P0-security-fixes)** — uitgevoerd in die volgorde: de veiligheidsfixes zijn klein en verlagen de risico's van elke volgende stap; de SSE-implementatie is de eerste zichtbare gebruikersverbetering.
