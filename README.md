# GPS Manager

Platform voor het beheren van **voertuigen, personen en GPS-apparaten**, met
een live **kaart** (posities, historie, geofences, alerts, rapportages en
taken). Hardware-trackers (o.a. Teltonika FMC920) sturen hun posities via het
AVL-protocol rechtstreeks naar de server; daarnaast is er ingest via API-keys
(browser/Android-app).

## Stack

- **Next.js** (App Router) + TypeScript + Tailwind — frontend + API (`gps-web`)
- **PostgreSQL** + Prisma — database (alleen localhost)
- **teltonika/server.mjs** — aparte Node.js AVL TCP-listener (`gps-tcp`)
- **nginx** — HTTPS-reverse-proxy (443) + stream-proxy voor het GPS-verkeer (5556)
- **systemd** — services `gps-web`, `gps-tcp`, `gps-jobs` (background worker)

## FMC920 TCP-architectuur (kort)

```
Teltonika FMC920 (AVL over TCP/TLS)
        |  publiek: <GPS_PUBLIC_HOST>:<GPS_PUBLIC_PORT>  (5556)
        v
nginx stream  ----------------------->  gps-tcp  (teltonika/server.mjs)
        |                                  |  127.0.0.1:5027 (interne listener)
        |                                  |  POST /api/ingest/teltonika
        |                                  v
browser --HTTPS--> nginx :443 ----->  gps-web  (Next.js, 127.0.0.1:3000)
                                             |
gps-jobs (background worker)  --------------+
                                             v
                              PostgreSQL 127.0.0.1:5432 (alleen localhost)
```

De FMC920 verbindt **niet via HTTP**, maar via ruwe AVL/TCP (of TLS) op de
publieke poort; nginx stream proxy’t die naar de interne listener, die de
records decodeert en met `TELTONIKA_INGEST_KEY` naar de Next.js-app duwt.
Publiek open: 22/80/443/5556 — alle andere poorten blijven op 127.0.0.1
(zie `DEPLOYMENT.md`, "Poortoverzicht").

## Lokaal starten

Zie **`opstarten.md`** voor de volledige stappen (database starten, `npm
start`, inloggen, cloud-link). In het kort:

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
| `opstarten.md` | Lokaal starten en inloggen |
| `CODEBASE_GUIDE.md` | Routing- en architectuurgids (paden, features, API) |
| `DEPLOYMENT.md` | Productie-deployment (server, firewall, TLS, devices) |
| `deploy/` | Runbook, provisioning-checklist, nginx/systemd-configs |
| `docs/` | Beslissingen, planning, audits, rapporten |

## Controles

```bash
npm run lint        # ESLint
npm run typecheck   # TypeScript (tsc --noEmit)
npm run build       # productiebuild
```
