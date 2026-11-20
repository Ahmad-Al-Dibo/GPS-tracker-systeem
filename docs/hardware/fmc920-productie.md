# FMC920 koppelen — productie (autosab.duckdns.org)

Status per 2026-11-20: de volledige productieketen is getest en groen.
Alleen het apparaat zelf hoeft nog geconfigureerd.

## Keten (klaar)

```
FMC920 ──TLS──► autosab.duckdns.org:5556 (nginx stream, LE-cert RSA+ECDSA)
                    └─► 127.0.0.1:5027 (teltonika/server.mjs)
                          └─► POST http://127.0.0.1:3000/api/ingest/teltonika
                                └─► PostgreSQL → dashboard
```

- TLS-terminatie op nginx (TLS 1.2+1.3, RSA-ciphers voor FMC920-compatibiliteit).
- Auto-renewal: certbot-timer + nginx-reload.
- Firewall: ufw 22/80/443/5556; Netcup SCP-firewall moet 5556/tcp toestaan.
- Nieuwe IMEIs worden automatisch aangemaakt met status `pending`.

## Instellingen (Teltonika Configurator → Server)

| Veld | Waarde |
|---|---|
| Server domain | `autosab.duckdns.org` |
| Server port | `5556` |
| Protocol | TLS with domain (param 2006 = `2`) |
| Data codec | **Codec 8 Extended** |
| ACK type | **AVL** |
| APN | APN van de SIM-provider |

### Als SMS-commando's (twee spaties vooraf!)

```
  setparam 2004:autosab.duckdns.org
  setparam 2005:5556
  setparam 2006:2
  setparam 2007:JOUW-APN
```

### Let op

- **Geen API-key in het apparaat** — authenticatie loopt server-side
  (`TELTONIKA_INGEST_KEY` tussen gps-tcp en gps-web).
- Certificaat is Let's Encrypt: het apparaat moet een recent trust-store hebben
  (ISRG Root). Bij problemen: `2006:3` (TLS with CA) en het ISRG Root X1/X2
  certificaat uploaden via Configurator → SSL Settings.
- Device-RTC moet redelijk kloppen (certificaatdatumvalidatie).

## Na de eerste verbinding

1. Dashboard → **Devices** → de tracker verschijnt automatisch (`pending`).
2. Klik **Connect** → status `active`.
3. **Koppel aan voertuig** (zonder voertuig-link worden posities niet opgeslagen!).
4. Controleren: `journalctl -u gps-tcp -f` (IMEI + records) en `SELECT count(*)
   FROM ingest_points;`.
5. SMS `  getrecord` (twee spaties) triggert direct een batch.

## Monitoring / troubleshooting

```bash
journalctl -u gps-tcp -f                    # AVL-inkomsten
journalctl -u gps-web -f                    # HTTP-ingest
curl -s http://127.0.0.1:8787/health        # gps-tcp status (loopback only)
tail -f /var/log/nginx/gps-tcp.log          # nginx stream-verbindingen
```

Backups: cron 02:00 (`deploy/scripts/backup.sh` → `/var/backups/gps-tracking/`).
DuckDNS-refresh: cron 03:15 (`/usr/local/bin/duckdns-update.sh`; token in
`/etc/gps-tracking/duckdns-token` — vul je DuckDNS-token daar in!).
