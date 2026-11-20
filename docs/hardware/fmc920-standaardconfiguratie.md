# FMC920 — Standaardconfiguratie voor alle devices

Versie 1.0 · 2026-11-20 · Teltonika Configurator 1.8.10 / FW 04.00.00 Rev:14
Scope: alle FMC920-trackers van de vloot (fleet-profiel). Per voertuig afwijkende
waarden staan apart vermeld onderaan.

Bewaar na invullen via **Save to file** als `fmc920-standaard-12v.cfg` (en apart
voor 24V-vrachtwagens) — dan is uitrollen naar nieuwe devices één "Load from file".

---

## 1. GPRS (verbinding)

| Instelling | Waarde | Toelichting |
|---|---|---|
| GPRS Context | **Enable** | |
| APN | `internet.mobiel` | per SIM-provider; standaard voor huidige SIMs |
| APN Username / Password | leeg | |
| GPRS Authentication | **Normal (PAP)** | werkt met huidige SIM; None als provider niet authenticert |
| Limit Connection Errors | **Enable** | voorkomt oneindige reconnect-loops |
| Auto APN Search | **Disable** | voorspelbaar gedrag (Enable alleen bij gemengde SIM-providers) |

### Server Settings

| Instelling | Waarde |
|---|---|
| Domain | `autosab.duckdns.org` |
| Port | `5556` |
| Protocol | **TCP** |
| TLS Encryption | **TLS/DTLS** ⚠️ verplicht |

⚠️ **TLS-mode controleren in de Security-tab**: SSL-mode = **"TLS with domain"**.
Biedt de firmware alleen "TLS with domain and CA cert"? Upload dan
[isrgrootx1.pem](https://letsencrypt.org/certs/isrgrootx1.pem) als CA Certificate.
(Zonder werkende TLS-mode sluit het apparaat de verbinding zonder data te sturen.)

### Second Server

| Instelling | Waarde |
|---|---|
| Server Mode | **Disabled** |

### Records Settings

| Instelling | Waarde | Toelichting |
|---|---|---|
| Open Link Timeout (s) | `30` | |
| Response Timeout (s) | `30` | |
| Network Ping Timeout (s) | `30` | nu `0`; 30 houdt de link levend en detecteert dode verbindingen |
| Sort by | **Oldest** | ⚠️ niet wijzigen — onze server verwerkt op volgorde |
| ACK Type | **AVL** | ⚠️ niet wijzigen — verplicht voor onze server |

### FOTA WEB

| Instelling | Waarde |
|---|---|
| Status | **Enable** (fm.teltonika.lt:5000, 720 min) | firmware-updates op afstand |

---

## 2. System

| Instelling | Waarde | Toelichting |
|---|---|---|
| Movement Source | **Accelerometer** | |
| Speed Source | **GNSS** | geen CAN in de vloot |
| Saving/Sending Without Time Sync | **After Time Sync** | ⚠️ voorkomt 1970-timestamps; onze server verwacht echte tijden |
| LED Indication | **Enable** | handig bij montage; Disable voor discrete plaatsing |
| GNSS Source | **GPS + GLONASS + Galileo** | Galileo erbij = snellere fix in Europa |
| Battery Charge Mode | **On Need** | |
| Data Protocol | **Codec 8 Extended** | ⚠️ verplicht — onze decoder ondersteunt 8/8E |
| Advanced Pulse Counters | DIN1 | |
| Static Navigation | **Enable** | filtert GPS-drift bij stilstaande voertuigen |

### Sleep Settings

| Instelling | Waarde | Toelichting |
|---|---|---|
| Sleep Mode | **Disable** | standaard: voertuigen op permanente voeding |
| (alternatief) | GNSS Sleep, Timeout 15 min | alleen bij batterijzorg |

### Ignition Settings

| Instelling | Waarde | Toelichting |
|---|---|---|
| Ignition Source | **Power Voltage** | |
| High / Low Voltage | **per voertuigtype** | 12V-auto: ca. 13 500 / 12 500 mV · 24V-vrachtwagen: ca. 27 000 / 25 000 mV |

### Time Sync

| Instelling | Waarde |
|---|---|
| NTP Resync (h) | `3` |
| NTP Server 1 / 2 | `pool.ntp.org` / `time.nist.gov` |

### Accelerometer / AGPS

| Instelling | Waarde |
|---|---|
| Accelerometer Auto Calibration | **Disable** |
| Gravity Filter | **Enable** |
| AGPS Home / Roaming / Unknown | **Enable / Enable / Enable** |
| AGPS File Duration | **6 Hours** |

---

## 3. Data Acquisition

| Instelling | On Stop | Moving |
|---|---|---|
| Min Period (s) | `300` | `30` |
| Min Distance (m) | — | `100` |
| Min Angle (°) | — | `10` |
| Min Speed Delta (km/h) | — | `10` |
| Min Saved Records | `1` | `1` |
| Send Period (s) | `300` | `30` |

Alle drie de netwerkprofielen (Home / Roaming / Unknown) dezelfde waarden.
Profiel: detail tijdens het rijden (30 s), zuinig bij stilstaan (300 s) —
gekozen 2026-11-20.

| On Demand Tracking | Waarde |
|---|---|
| Period (s) / Duration (s) | `10` / `600` |

---

## 4. Features

| Feature | Scenario | Eventual Records | Overig |
|---|---|---|---|
| Eco/Green Driving | **Disable** | — | optioneel later |
| **Overspeeding** | **High Priority** | **Enable** | Max Speed = **110 km/h** (gekozen 2026-11-20) · Output: None · géén SMS (platform meldt) |
| Network Jamming | **High Priority** | **Enable** | antidiefstal |
| GNSS Jamming | **High Priority** | **Enable** | antidiefstal |
| Immobilizer | **Disable** | — | vereist beacons |
| SECO | **Disable** | — | |
| DOUT Control Via Call | **None** | — | |

## 5. Accelerometer Features

| Feature | Scenario | Eventual Records | Overig |
|---|---|---|---|
| Excessive Idling | **Low Priority** | Enable | Enter 300 s / Exit 5 s |
| **Unplug Detection** | **Panic Priority** | **Enable** | Advanced · Speed Threshold 0 · Unplug Delay 0 |
| **Towing Detection** | **High Priority** | **Enable** | 0.4 g / 5° / 1600 ms · Data Acquisition Change: Enable |
| **Crash Detection** | **High Priority** | **Enable** | 20 ms / 2500 mG · Trace Full · Crash Counter: Enable |

## 6. Trip \ Odometer

| Instelling | Waarde |
|---|---|
| Trip Scenario | **Low Priority**, Eventual Records **Enable** |
| Trip Mode | **Continuous** |
| Start Speed (km/h) | `5` |
| Ignition OFF Timeout (s) | `60` |
| Odometer Calculation Source | **GNSS** |
| **Odometer Value (km)** | ⚠️ **per voertuig** — tellerstand bij montage invullen |
| Private/Business Mode | **Disable** |

## 7. Uit / leeg laten

| Tab | Instelling |
|---|---|
| Auto Geofence | **Disable** (geofences draaien server-side in het platform) |
| SMS Events | leeg (alerts via platform) |
| GSM Operators | leeg |
| Bluetooth / Beacon List | leeg (tenzij driver-ID via beacons) |
| SMS \ Call Settings | authorized number(s) voor SMS-beheer instellen (`  getrecord`, `  setparam`) |

---

## Per voertuig aan te passen

1. **APN** — als de SIM van een andere provider is
2. **Ignition thresholds** — 12V vs 24V
3. **Odometer Value** — tellerstand bij montage
4. **Max Speed** — afwijkende limiet per voertuigtype (of via platform-regels)

## Platform-notities

- Device-niveau overspeed = harde grens; **per-voertuig limieten** kun je fijner
  afstellen via Dashboard → **Rules** (snelheidsdrempel per voertuig).
- Eventual Records zorgen dat events (overspeed/unplug/crash) direct verstuurd
  worden i.p.v. op de volgende send-periode.
- Na wijzigingen: **Save to device** → **Reboot device** → controleer via
  `journalctl -u gps-tcp -f` op de server.
