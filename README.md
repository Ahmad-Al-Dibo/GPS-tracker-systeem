# GPS Manager

Platform voor het beheren van **voertuigen, personen en GPS-apparaten**, met
een live **kaart** (posities, historie, geofences, alerts, rapportages, taken),
voertuigbeheer met foto's/documenten en real-time updates. Hardware-trackers
(Teltonika FMC920) sturen hun posities via het AVL-protocol rechtstreeks naar
de server; daarnaast is er ingest via API-keys (browser/Android-app).

**Status:** productie draait op `https://autosab.duckdns.org` (Netcup VPS) met
een live FMC920. De actuele takenlijst staat in [`docs/STATUS.md`](docs/STATUS.md).

## Stack

- **Next.js** (App Router) + TypeScript + Tailwind — frontend + API (`gps-web`)
- **PostgreSQL** + Prisma — database (alleen localhost)
- **teltonika/server.mjs** — aparte Node.js AVL TCP-listener (`gps-tcp`)
- **nginx** — HTTPS-reverse-proxy (443) + TLS-stream voor GPS-verkeer (5556)
- **systemd** — services `gps-web`, `gps-tcp`, `gps-jobs` (background worker)

## FMC920 TCP-architectuur

```
Teltonika FMC920 (AVL over TCP/TLS)
        |  publiek: <GPS_PUBLIC_HOST>:<GPS_PUBLIC_PORT>  (5556, TLS bij nginx)
        v
nginx stream (TLS-terminatie)  --->  gps-tcp  (teltonika/server.mjs)
                                       |  127.0.0.1:5027 (interne listener)
                                       |  POST /api/ingest/teltonika
                                       v
browser --HTTPS--> nginx :443 ----->  gps-web  (Next.js, 127.0.0.1:3000)
                                          |  + /api/stream (SSE, live posities)
gps-jobs (background worker)  -----------+
                                          v
                            PostgreSQL 127.0.0.1:5432 (alleen localhost)
```

De FMC920 verbindt **niet via HTTP**, maar via ruwe AVL/TCP (of TLS) op de
publieke poort; nginx stream proxy't die (met TLS-terminatie) naar de interne
listener, die de records decodeert en met `TELTONIKA_INGEST_KEY` naar de
Next.js-app duwt. Publiek open: 22/80/443/5556 — alle andere poorten blijven
op 127.0.0.1 (zie `docs/operations/deployment.md`, "Poortoverzicht").

## Belangrijkste functionaliteit

- **Live kaart** met voertuigen, geofences, locaties — posities updaten automatisch (SSE)
- **Voertuigbeheer**: CRUD, foto's, documenten (PDF), GPS-historie, taken, device-koppeling
- **Personen** met pasfoto's en voertuigkoppelingen
- **Trackers**: hardware (IMEI, auto-registration) + mobiele app (tracker-key)
- **Alerts & regels** (snelheid, geofence, uren) + notificaties
- **Developer-pagina** (`/app/dev`): servermetrics, API-fouten, terminal-logs
- Rapportages (CSV), locatiebeheer, prullenbak, audit-logging

## Lokaal starten

Zie **[`docs/setup/lokaal.md`](docs/setup/lokaal.md)** voor de volledige stappen.
In het kort:

```bash
cp .env.example .env      # invullen
npm install
npx prisma migrate deploy
npm run db:seed
npm run dev               # of: npm run build && npm start
```

## Documentatie

| Bestand | Inhoud |
|---|---|
| [`docs/STATUS.md`](docs/STATUS.md) | **Taken & roadmap — wat is gedaan/lopend/gepland/geannuleerd** |
| [`docs/setup/lokaal.md`](docs/setup/lokaal.md) | Lokaal starten en inloggen |
| [`docs/architecture/CODEBASE_GUIDE.md`](docs/architecture/CODEBASE_GUIDE.md) | Routing- en architectuurgids |
| [`docs/operations/deployment.md`](docs/operations/deployment.md) | Productie-deployment (server, TLS, devices) |
| [`docs/hardware/`](docs/hardware/) | FMC920-standaardconfiguratie + productiekoppeling |
| [`deploy/RUNBOOK-NETCUP.md`](deploy/RUNBOOK-NETCUP.md) | Uitgevoerd provisioning-runbook |
| [`docs/audits/`](docs/audits/) | Code-reviews, compatibiliteitsaudit, phase-rapporten |
| [`docs/beslissingen/`](docs/beslissingen/) | Architectuurbeslissingen (met superseded-markeringen) |
| [`docs/reports/`](docs/reports/) | Rapportages RP001–RP003 + [interactief testrapport 2026-12-18](docs/reports/testrapport-2026-12-18.html) |
| [`docs/archive/`](docs/archive/) | Historisch materiaal (verouderde paden, duidelijk gemarkeerd) |

## Controles

```bash
npm run lint        # ESLint
npm run typecheck   # TypeScript (tsc --noEmit)
npm run build       # productiebuild
npm run test:e2e    # API-tests (server moet draaien)
```

Meer tests: zie `docs/setup/lokaal.md` ("Tests draaien").
Volledige testuitslag (29/29) met uitleg in gewone taal: `docs/audits/2026-12-18-systeemcheck-rapport.md` of open `docs/reports/testrapport-2026-12-18.html` in je browser.
