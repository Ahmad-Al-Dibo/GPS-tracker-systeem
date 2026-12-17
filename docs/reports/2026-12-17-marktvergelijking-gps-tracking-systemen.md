# Marktvergelijking GPS-tracking systemen — GPS Manager vs. de markt

**Status:** Informatief — marktonderzoeksrapport (subagent-taak)
**Datum:** 2026-12-17
**Onderwerp:** Vergelijking van het eigen "GPS Manager"-platform met 13 bestaande
GPS-/fleettrackingsystemen (open source én commercieel, NL én internationaal).

---

## 1. Inleiding

Dit rapport brengt het eigen systeem (**GPS Manager**: self-hosted Next.js +
PostgreSQL-platform op een eigen VPS, Teltonika FMC920-trackers via AVL/TCP/TLS,
plus mobiele app-ingest) in kaart ten opzichte van bestaande oplossingen op de
markt voor fleet-/voertuig-GPS-tracking.

Doelgroep van het eigen systeem: **klein/middelgroot wagenpark (10–80 apparaten),
Nederlandstalig**. De markt is grofweg in drie lagen te verdelen:

1. **Enterprise-cloud (Samsara, Geotab, Verizon Connect, Motive, Webfleet):**
   per-voertuig-abonnementen van ca. $15–60 per voertuig per maand, hardware +
   contract (vaak 36 maanden), gesloten platform, sterke API's en apps.
2. **Platform/reseller-laag (Wialon, GpsGate, Navixy):** per-device-abonnement
   of licentie, white-label, veelal self-host- of on-site-optie, gericht op
   telematica-dienstverleners.
3. **Open source / DIY (Traccar, OpenGTS, OwnTracks):** gratis software,
   zelf hosten, eigen onderhoudslast.
4. **Nederlandse mkb-spelers (FleetGO, Cartracker, Navirec, Fleet Track Holland):**
   lage instapprijzen (€5–15 per voertuig per maand), sterk op **sluitende
   rittenregistratie voor de Belastingdienst**.

Het eigen systeem zit qua functies voornamelijk in laag 2/3 (self-hosted,
eigen hardware-koppeling) maar met de bedoeling laag 4 (NL-markt, mkb) te
bedienen zonder per-device licentiekosten.

---

## 2. Methodologie & bronnen

- **Methode:** internetzoekopdrachten (websearch) + het ophalen van
  vendor-/vergelijkingspagina's (webfetch), aangevuld met de eigen
  repository-context (`README.md`, `docs/STATUS.md` — bron van waarheid voor
  feature-status).
- **Peildatum:** 17 december 2026. Prijzen zijn indicatief: de meeste
  vendors geven geen publiek prijskaartje; waar geen officiële prijs is,
  staat een **onafhankelijke schatting** vermeld met bron.
- **Beperkingen:** prijzen variëren sterk per land, vlootomvang, contractduur
  en onderhandeling; "vanaf-prijzen" zijn zelden inclusief hardware/
  installatie. Prijzen in USD/EUR zijn niet omgerekend tenzij anders vermeld.
- **Scope-keuze:** 13 systemen vergeleken — 3 open source/self-hosted,
  3 platform/commercial met self-host-optie, 4 enterprise-cloud, 3 NL-spelers.
  Niet meegenomen (buiten scope / te niche): CalAmp, Spotio/Radarr (CRM, geen
  tracking), Fleet Complete, Navixy (wel genoemd als referentie).

**Kernbronnen (overzicht):**

| Categorie | Bronnen |
|---|---|
| Open source | https://www.traccar.org/ · https://github.com/traccar/traccar · http://www.opengts.org/ · https://owntracks.org/ |
| Platform | https://gpsgate.com/pricing · https://wialon.com/en/pricing |
| Enterprise | https://www.samsara.com/pricing · https://geotab.com/software-packages · https://www.verizonconnect.com/ · https://gomotive.com/ · https://www.webfleet.com/ |
| NL-markt | https://fleetgo.nl/ · https://cartracker.nl/prijzen · https://navirec.myshopify.com/ · https://fleettrackholland.nl/prijzen/ |
| Vergelijkingsbronnen | https://traccar.org/traccar-alternatives · https://routly.app/blog/ · https://tech.co/fleet-management/ · https://itqlick.com/ |

---

## 3. Profielen per systeem

### 3.1 Traccar (open source, internationaal)

- **Prijsmodel:** software **gratis** (Apache-2.0, zelf hosten = €0 licentie);
  officieel managed hosting vanaf **$9,95/mnd** (5 devices) of $19,95/mnd
  (20 devices), dedicated "Tracking Server" vanaf **$49,95/mnd** (50 devices).
- **Kernfeatures:** live tracking, geofences, meldingen (push/e-mail), rapporten
  (export naar Excel), historie, mobiele apps (Android/iOS), SDK om een telefoon
  als tracker te gebruiken.
- **Hardware:** **2000+ modellen, 200+ protocollen** — waaronder Teltonika
  (Codec 8/8E/16, poort 5027), Jimi/Concox, Ruptela, Queclink, Suntech.
- **Open source?** Ja (Apache-2.0). **Zelf-hosted?** Ja — Windows/Linux,
  elke SQL-database; ook als Docker.
- **Scalering:** monolithische Java-server; geschikt van hobby tot
  duizenden devices bij voldoende hardware.
- **API:** REST-API + Traccar Client SDK; actieve community, releases elke
  paar weken.
- **Sterk:** breedste device-ondersteuning ter wereld, gratis, grootste
  community, directe Teltonika-familie-ondersteuning.
- **Zwak:** UI/functionele diepte (brandstof, CAN, rijgedrag, video) minder dan
  enterprise; geen SLA/support tenzij je betaalt; **onderhoudslast = van jou**
  (updates, security, uptime).
- **Bronnen:** https://www.traccar.org/ · https://www.traccar.org/pricing/ ·
  https://www.traccar.org/devices/ · https://github.com/traccar/traccar ·
  https://traccar.org/traccar-alternatives

### 3.2 OpenGTS (open source, internationaal)

- **Prijsmodel:** gratis (Apache-2.0), zelf hosten.
- **Kernfeatures:** web-based tracking, geofences, rapporten, SMS-commando's;
  oorspronkelijk gericht op wagenparkdienstverleners.
- **Hardware:** breed, via eigen decoder-configuraties; Teltonika via
  aangepaste inrichting.
- **Open source?** Ja. **Zelf-hosted?** Ja (Java + servlet-container).
- **Scalering:** matig; project is sinds ca. **2020 niet meer actief
  uitgebracht** (bron: Routly-vergelijking).
- **API:** eigen API; minder modern dan Traccar.
- **Sterk:** volledige controle, nul licentiekosten, bewezen historie.
- **Zwak:** verouderende codebase/communities, meer maatwerk, geen
  moderne apps.
- **Bronnen:** http://www.opengts.org/ ·
  https://routly.app/blog/open-gts-vs-traccar (via
  https://traccar.org/traccar-alternatives)

### 3.3 OwnTracks (open source, persoonlijke tracking)

- **Prijsmodel:** gratis (MIT-achtige open source), zelf hosten (MQTT of HTTP).
- **Kernfeatures:** telefoon als tracker (Android/iOS), eigen server
  (Recorder), privacy-first, open protocollen.
- **Hardware:** geen — alleen telefoons.
- **Open source?** Ja. **Zelf-hosted?** Ja (bijv. Docker, MQTT-broker).
- **Scalering:** bedoeld voor personen/huishoudens, niet voor fleet-operations.
- **API:** MQTT/HTTP met open protocollen; weinig "management"-functies
  (geen rapportages, geen taken).
- **Sterk:** 100% datadiënt, minimale voetafdruk, ideaal als referentie voor
  "app als tracker"-architectuur (vergelijkbaar met de eigen mobiele ingest).
- **Zwak:** geen fleetfeatures (geen geofence-alerts-workflow, rapporten,
  taken), geen hardware-ondersteuning.
- **Bronnen:** https://owntracks.org/ ·
  https://selfhosting.sh/apps/owntracks ·
  https://aiqconnect.com/open-source-gps-tracking-software

### 3.4 GpsGate (platform, Zweden — cloud én on-site)

- **Prijsmodel:** **GpsGate Cloud: $3/device/maand** (usage-based, 5-unit
  minimum, geen contract, maandelijks opzegbaar); enterprise volume-prijzen op
  aanvraag; **GpsGate On-site** (eigen Windows Server + MySQL/SQL Server) op
  aanvraag; legacy-perpetual-licenties mogelijk.
- **Kernfeatures:** real-time tracking, trips, events/alarms, reports,
  white-label, "Store" voor extra kaarten/functies, configurator, simulator
  om zonder hardware te testen.
- **Hardware:** alle grote merken (Teltonika o.a.), GpsGate verkoopt zelf geen
  hardware.
- **Open source?** Nee. **Zelf-hosted?** Ja — GpsGate On-site achter je eigen
  firewall.
- **Scalering:** van kleine fleets tot enterprise (reseller-model).
- **API:** API + integraties; sterke focus op "build your own fleet solution".
- **Sterk:** laagste per-device prijs van de commerciële spelers, flexibele
  hosting, geen lock-in (pay-as-you-go).
- **Zwak:** Windows-server-assumptie bij on-site; minder merkbekendheid bij
  eindgebruikers; prijs per device telt op bij grotere vloten.
- **Bronnen:** https://gpsgate.com/pricing ·
  https://gpsgate.com/products/gpsgate_server ·
  https://routly.app/blog/gpsgate-alternative

### 3.5 Wialon (platform, Wit-Rusland/Gurtam — partnermodel)

- **Prijsmodel:** **maandelijks abonnement gebaseerd op gemiddeld aantal
  gekoppelde voertuigen** + gebruikte functionaliteit; korting naar omzet en
  functiegebruik; activatiecodes voor tijdelijke projecten. **Geen publieke
  prijs** — offerte via 2.700+ partners. Onafhankelijke schatting: instap ca.
  **~$150/mnd** (checkthat.ai), ruim boven het gemiddelde van $15–60/voertuig.
- **Kernfeatures:** real-time tracking, geofences, rijgedrag, brandstofcontrole
  (FLS), tachograaf, onderhoud, routeplanning, video-telematics, indoor
  tracking, CO₂-rapportage, no-code "Wialon Platform"-bouwer.
- **Hardware:** **4.100+ apparaattypes**; 20.387 FMC920's gekoppeld aan het
  Wialon Data Center (bron: Wialon-hardwarepagina) — dus ook de eigen tracker.
- **Open source?** Nee. **Zelf-hosted?** Ja — **Wialon Local** (server op
  eigen infrastructuur).
- **Scalering:** 4+ miljoen voertuigen wereldwijd, 160+ landen.
- **API:** uitgebreide API/SDK; sterke reputatie ("fantastische API",
  99,97% uptime volgens klant).
- **Sterk:** breedste feature-set in de markt, hardware-agnostisch, partner-
  ecosysteem, Nederlandse referentiecases (Buko Infrasupport: −30% fleetkosten).
- **Zwak:** **geen direct verkoopkanaal** (je zit vast aan een partner),
  prijstransparantie laag, complexiteit/training nodig.
- **Bronnen:** https://wialon.com/en/pricing · https://wialon.com/ ·
  https://wialon.com/en/gps-hardware/auto/teltonika-fmc920 ·
  https://checkthat.ai/brands/wialon ·
  https://wialon.com/en/case-studies/smarter-traffic-control-solutions-netherlands

### 3.6 Geotab (enterprise-cloud, Canada)

- **Prijsmodel:** geen publiek prijskaartje; via resellers. Onafhankelijke
  schattingen: **hardware $80–120 eenmalig** of bundel **~$30–40/voertuig/
  maand** (tech.co), software-only **$20–40/voertuig/maand** (itqlick).
- **Kernfeatures:** MyGeotab-portaal, 400+ Marketplace-integraties, trips,
  zones, alerts, onderhoudsplanning, IFTA, ELD-compliance, brandstofkaart,
  driver behaviour, keyless/shared fleet (GO9 + IOX).
- **Hardware:** eigen **GO**-trackers (OBD, self-install) + IOX-accessoires;
  geen vrije hardwarekeuze.
- **Open source?** Nee. **Zelf-hosted?** Nee (cloud); wél een **open API en
  API-Adapter** die je lokaal/ond-prem kunt draaien om data naar je eigen
  database te streamen.
- **Scalering:** enterprise, miljoenen voertuigen.
- **API:** JSON-RPC 2.0, officiële SDK's (GitHub), OpenAPI — een van de
  meest gedocumenteerde API's in de markt.
- **Sterk:** diepe voertuigdiagnostics (CAN, foutcodes, brandstof),
  integratie-ecosysteem, data-eigenaar-vriendelijke export.
- **Zwak:** **vendor lock-in op hardware**, geen self-hosting van het platform,
  prijs via reseller (transparantie laag), overkill voor 10–80 apparaten.
- **Bronnen:** https://geotab.com/software-packages ·
  https://tech.co/fleet-management/geotab-review-fleet-management ·
  https://itqlick.com/mygeotab ·
  https://developers.geotab.com/myGeotab/introduction/ ·
  https://geotab.com/blog/mygeotab-api-adapter

### 3.7 Samsara (enterprise-cloud, VS)

- **Prijsmodel:** **$27–60/voertuig/maand**, 36-maanden contract; publieke
  Sourcewell-prijslijst: gateway-licentie **$39/voertuig/maand**, dual-facing
  AI-dashcam-licentie $55/maand; hardware eenmalig **$99–578/voertuig**.
- **Kernfeatures:** live tracking, ELD/compliance, AI-dashcams, driver
  safety-scores, inspecties, werkorders, brandstof, integraties, mobile apps.
- **Hardware:** eigen Vehicle Gateway (VG34) + camera's — **geen vrije
  keuze**.
- **Open source?** Nee. **Zelf-hosted?** Nee — uitsluitend cloud.
- **Scalering:** enterprise (5.000+ voertuigen-segmenten op pricing-page).
- **API:** goed gedocumenteerde publieke REST-API, webhooks, partner-programma.
- **Sterk:** modernste UX, sterkste video-AI, snelle support, alles-in-één.
- **Zwak:** duurste optie, 36-maanden lock-in, geen self-hosting, hardware-
  verplichting, NL-ondersteuning beperkter dan lokale spelers.
- **Bronnen:** https://www.samsara.com/pricing ·
  https://airpinpoint.com/compare/samsara-pricing ·
  https://spotsaas.com/blog/samsara-pricing ·
  https://smartsourceguide.com/fleet-tracking/samsara-pricing

### 3.8 Verizon Connect Reveal (enterprise-cloud, VS)

- **Prijsmodel:** geen publieke prijs; GSA-ratecard basis **$15,95/voertuig/
  maand** (basis tracking), Reveal Starter **~$23,50/voertuig/maand**, volledige
  Reveal **~$35–55/voertuig/maand**; installatiekosten $150–450; contracten
  meestal 36 maanden.
- **Kernfeatures:** GPS-tracking, AI-dashcams, rittenregistratie, compliance,
  ritplanning, rapportage, mobile apps (bestuurder + wagenparkbeheerder).
- **Hardware:** eigen trackingsystemen (incl. plug-and-play en bedrade units).
- **Open source?** Nee. **Zelf-hosted?** Nee — cloud.
- **Scalering:** enterprise (Verizon-netwerk, VS-gericht; NL minder sterk).
- **API:** beschikbaar (Reveal API), minder gedocumenteerd dan Geotab/Samsara.
- **Sterk:** lage basisprijs via ratecard, sterke compliance/fleet-video,
  grote installatiebase.
- **Zwak:** berichten over **contractvoorwaarden en opzegproblemen** in reviews
  (tech.co: "equipment and features need for the business"), lock-in,
  supportkwaliteit wisselend.
- **Bronnen:** https://www.verizonconnect.com/ ·
  https://tech.co/fleet-management/verizon-connect-reveal-review ·
  https://techradar.com/reviews/verizon-connect ·
  https://fleetopsclub.com/software/verizon-connect/pricing ·
  https://makerstack.co/reviews/verizon-connect-review

### 3.9 TomTom WEBFLEET / Webfleet (enterprise-cloud, NL/EU)

- **Prijsmodel:** offerte-based, **vanaf ~$25/voertuig/maand** (itqlick);
  UK-schatting **£10–15 (Core) / £20–25 (Pro) / £30–35 per voertuig/maand**;
  sommige bronnen noemen vanaf £4–8 voor instap.
- **Kernfeatures:** real-time tracking, rittenregistratie (sluitend,
  privacy-vriendelijk), ritplanning/dispatch, driving behaviour, brandstof,
  onderhoud, tachograaf, WEBFLEET.connect-API + PRO.connect-SDK, mobiele apps
  (WEBFLEET Work App + TomTom GO Fleet).
- **Hardware:** eigen OBD/self-install trackers + TomTom-hardware.
- **Open source?** Nee. **Zelf-hosted?** Nee — cloud.
- **Scalering:** mkb tot enterprise, sterk in Europa/NL.
- **API:** WEBFLEET.connect API (API-key aanvragen als klant), goed
  gedocumenteerd, NL-talige integratie-partners.
- **Sterk:** **Nederlandse wortels en NL-marktaanwezigheid**, sterke
  rittenregistratie, integraties, herkenbaar merk.
- **Zwak:** per-voertuig-prijs hoog voor kleine vloten, data-overdracht via
  API-key-aanvraagtraject, geen self-hosting.
- **Bronnen:** https://www.webfleet.com/ · https://itqlick.com/tomtom-webfleet ·
  https://expertsure.com/uk/vehicle-tracking/webfleet-review ·
  https://webfleet.com/nl_nl/webfleet/products/business-integration ·
  https://portals.webfleet.com/s/article/How-to-apply-for-WEBFLEET-connect

### 3.10 Motive (enterprise-cloud, VS, voorheen KeepTruckin)

- **Prijsmodel:** geen publieke prijs; schattingen **$25–50/voertuig/maand**
  (Essentials ~$20–25, Pro ~$28–40, platform met spend management $40–55);
  hardware ~$150; contract vanaf 12 maanden.
- **Kernfeatures:** ELD-compliance, real-time GPS, geofences, AI-dashcams,
  dispatch, IFTA-rapportage, documentbeheer, uitgavenbeheering (fleet cards).
- **Hardware:** eigen ELD-units + camera's.
- **Open source?** Nee. **Zelf-hosted?** Nee — cloud.
- **Scalering:** mkb–enterprise, sterk in VS-transport.
- **API:** publieke API beschikbaar.
- **Sterk:** kortere contracten dan Samsara (12 mnd vs 36), sterke
  driver-workflow, goede prijs/kwaliteit.
- **Zwak:** VS-gericht (ELD = Amerikaans concept, minder relevant in NL),
  hardware-lock-in, geen self-hosting.
- **Bronnen:** https://gomotive.com/ ·
  https://fleetopsclub.com/software/motive/pricing ·
  https://airpinpoint.com/compare/samsara-vs-motive ·
  https://fleettechguide.com/fleet-management-telematics/motive-review-2026-runner-up-pick-for-eld-first-fleets-and-driver-workflow

### 3.11 FleetGO (Nederland)

- **Prijsmodel:** **vanaf €15,95/maand all-in** (softwarewatcher) /
  actie **€15/voertuig/maand** na 3 gratis maanden, 9 maanden vast;
  eigen kostenblog noemt segmenten: instap €5–10, middensegment €10–25 per
  voertuig/maand. Drie GPS-trackers: BlackBox, OBD-dongle, Easy Connect (4G).
- **Kernfeatures:** sluitende GPS-rittenregistratie (10 jaar bewaarplicht),
  live track & trace, rijgedrag, tachograafbestanden automatisch,
  onderhoudsplan, warehouse/logistiek-suite, API/eventstream voor koppelingen.
- **Hardware:** eigen trackers (BlackBox/OBD/Easy Connect), 4G.
- **Open source?** Nee. **Zelf-hosted?** Nee — cloud.
- **Scalering:** mkb–groot (zzp tot grote vloten), sterk in NL.
- **API:** ja (documentatie + eventstream; integratiepartners zoals Terp Studio).
- **Sterk:** **Nederlandse fiscale rittenregistratie out-of-the-box**,
  all-in prijs, breed pakket (tracking + logistiek + magazijn).
- **Zwak:** geen self-hosting, hardware-verplichting, geen publiek API-prijzen-
  model, bij defect lopen abonnementskosten door (review-kritiek).
- **Bronnen:** https://fleetgo.nl/ · https://fleetgo.nl/track-en-trace-systeem/ ·
  https://fleetgo.nl/blog/wat-kost-fleetmanagement-software ·
  https://softwarewatcher.nl/fleetgo ·
  https://fleetgo.nl/blog/wat-kost-een-professioneel-rittenregistratiesysteem-gemiddeld ·
  https://terpstudio.nl/integraties/fleetgo

### 3.12 Cartracker (Nederland)

- **Prijsmodel:** **vanaf €7/voertuig/maand** (excl. btw, na testperiode);
  hardware/installatie apart (bv. koop ~€5/mnd + eenmalig €145, lease ~€10/mnd
  all-in volgens een partnerpagina).
- **Kernfeatures:** track & trace, live voertuiglocatie, automatisch parkeren,
  berijdersapp, rittenregistratie, configurator die de prijs direct toont.
- **Hardware:** eigen units; ook "zonder hardware"-opties genoemd.
- **Open source?** Nee. **Zelf-hosted?** Nee — cloud.
- **Scalering:** klein mkb (1–50 voertuigen) — het segment van het eigen
  systeem.
- **API:** beperkt/doorverwijzend; sterke focus op self-service.
- **Sterk:** **transparante, laagste NL-prijs**, gratis testperiode,
  self-service aankooptraject, Nederlandstalige support.
- **Zwak:** minder diepe features (geen brandstof/CAN/video), beperkte
  API/integraties, lock-in op eigen hardware.
- **Bronnen:** https://cartracker.nl/prijzen ·
  https://cartracker.nl/voertuigvolgsysteem ·
  https://fleettrackholland.nl/gps-tracker-bedrijfsauto-vergelijken-2026 ·
  https://boekhouder.nl/rittenregistratie/auto-van-de-zaak

### 3.13 Navirec (Baltische/EU-speler, actief in NL)

- **Prijsmodel:** **€69 eenmalig per device + €9/voertuig/maand**, rolling
  monthly, opzegtermijn 3 maanden, geen activatiekosten.
- **Kernfeatures:** real-time tracking, volledige routehistorie, geofences,
  rapporten, OBD-/accu-/bedrade self-install trackers.
- **Hardware:** eigen units (OBD-II, sigarettenaansteker, bedraad).
- **Open source?** Nee. **Zelf-hosted?** Nee — cloud.
- **Scalering:** van 1 tot honderden voertuigen.
- **API:** beperkt; sterk self-service-/e-commerce-model.
- **Sterk:** transparante prijs, geen lock-in (rolling contract), lage
  hardwarekosten.
- **Zwak:** minder NA/NL-merkbekendheid, beperktere enterprise-features.
- **Bronnen:** https://navirec.myshopify.com/pages/gps-tracking-for-delivery-service-fleets ·
  https://navirec.myshopify.com/en-eu/blogs/news/gps-tracker-contracts-explained ·
  https://navirec.myshopify.com/pages/navirec-vs-spytec

---

## 4. Vergelijkingstabel

### 4.1 Prijs & hosting

| Systeem | Prijsmodel (indicatief) | Open source | Zelf-hosted | Hardwarekeuze |
|---|---|---|---|---|
| **GPS Manager (eigen)** | **€0 licentie**; alleen VPS-kosten (Netcup) + eigen tijd | Nee (eigen code) | **Ja** (eigen VPS, NL/EU-data) | Teltonika FMC920 + eigen app |
| Traccar | Gratis zelf-host; managed $9,95–49,95/mnd | **Ja** (Apache-2.0) | **Ja** | Vrij — 2000+ modellen |
| OpenGTS | Gratis | **Ja** (Apache-2.0) | **Ja** | Vrij, meer maatwerk |
| OwnTracks | Gratis | **Ja** | **Ja** | Alleen telefoons |
| GpsGate | **$3/device/mnd** cloud; on-site op aanvraag | Nee | **Ja** (Windows) | Vrij |
| Wialon | Abonnement o.b.v. voertuigen + functies (offerte) | Nee | **Ja** (Wialon Local) | Vrij — 4.100+ types |
| Geotab | ~$20–40/voertuig/mnd (schatting) | Nee | Nee (wel API-adapter lokaal) | **Alleen GO** |
| Samsara | $27–60/voertuig/mnd, 36 mnd contract | Nee | Nee | **Alleen eigen** |
| Verizon Connect | $15,95–55/voertuig/mnd, ~36 mnd | Nee | Nee | **Alleen eigen** |
| Webfleet (TomTom) | ~$25/voertuig/mnd (vanaf) | Nee | Nee | **Alleen eigen** |
| Motive | ~$25–50/voertuig/mnd, 12 mnd+ | Nee | Nee | **Alleen eigen** |
| FleetGO (NL) | Vanaf €15,95/mnd all-in / €15/voertuig | Nee | Nee | Eigen BlackBox/OBD/Easy |
| Cartracker (NL) | **Vanaf €7/voertuig/mnd** | Nee | Nee | Eigen units |
| Navirec | €69 device + €9/voertuig/mnd | Nee | Nee | Eigen units |

### 4.2 Features & techniek

| Systeem | Live kaart | Geofences | Alerts + notificatie | Rapporten | API | Mobile apps | Rijgedrag/brandstof/CAN | Taken/workflow | Onderhoudslast eigenaar |
|---|---|---|---|---|---|---|---|---|---|
| **GPS Manager** | Ja (SSE) | Ja | Snelheid/uren/geofence + in-app notificaties | **CSV** | Intern (API-keys) | Eigen APK (debug-signed) | Nee ( AVL-positie/snelheid) | **Ja (taken)** + voertuigdocumenten | **Hoog** (VPS, deploy, backups, security) |
| Traccar | Ja | Ja | Push/e-mail | Excel-export | REST + SDK | Ja (Android/iOS) | Beperkt (sensordata) | Nee | Hoog |
| OpenGTS | Ja | Ja | SMS/e-mail | Ja | Eigen | Beperkt/web | Beperkt | Nee | Hoog |
| OwnTracks | Beperkt | Ja (basic) | Nee | Nee | MQTT/HTTP | Ja | Nee | Nee | Laag |
| GpsGate | Ja | Ja | Events/alarms | Built-in reports | Ja | Ja | Ja (configuratie-afhankelijk) | Nee | Middel (on-site) |
| Wialon | Ja | Ja | Uitgebreid | Zeer uitgebreid | API/SDK sterk | Ja | **Ja — zeer breed** | Nee (platform-bouwer) | Middel (Local) / Laag (Hosting) |
| Geotab | Ja | Ja | Ja | IFTA, onderhoud, 400+ integraties | JSON-RPC + SDK | Ja | **Ja — diep (CAN, foutcodes)** | Beperkt | Laag (cloud) |
| Samsara | Ja | Ja | Push/e-mail/SMS | Uitgebreid | REST + webhooks | Ja | **Ja + video-AI** | Inspecties/werkorders | Laag (cloud) |
| Verizon Connect | Ja | Ja | Ja | Uitgebreid | API | Ja | Ja + video | Beperkt | Laag (cloud) |
| Webfleet | Ja | Ja | Ja | Rittenregistratie, planning | WEBFLEET.connect | Ja | Ja | Order/dispatch | Laag (cloud) |
| Motive | Ja | Ja | Ja | IFTA, docs | API | Ja | Ja + video | Document-workflow | Laag (cloud) |
| FleetGO | Ja | Ja | Ja | **Sluitende NL-rittenregistratie, 10 jr** | API/eventstream | Ja | Ja | Onderhoudsplan | Laag (cloud) |
| Cartracker | Ja | Ja | Ja | Rittenregistratie | Beperkt | Berijdersapp | Beperkt | Nee | Laag (cloud) |
| Navirec | Ja | Ja | Ja | Ja | Beperkt | Web/app | Beperkt | Nee | Laag (cloud) |

---

## 5. Positionering van het eigen systeem

### Waar het systeem staat

- **Functioneel** zit GPS Manager tussen Traccar (tracking-kern, self-hosted)
  en de NL-mkb-spelers (FleetGO/Cartracker): live kaart, geofences, alerts,
  **taken + voertuig-/persoonsbeheer met documenten** — dat laatste is breder
  dan pure trackers en een reëel onderscheid t.o.v. Traccar/OpenGTS/OwnTracks.
- **Financieel** is het uniek: **geen per-device licentie**. Bij 80 apparaten
  is dat al gauw €560–3.120/maand bij de concurrentie (Cartracker €7 →
  GpsGate $3 → Samsara $39 per voertuig). De enige kosten zijn de VPS en
  ontwijd/tijd.
- **Datadiënt:** eigen PostgreSQL, eigen VPS, TLS-terminatie op eigen nginx —
  GDPR-vriendelijk en auditbaar (audit-logging, retentie, prullenbak, 2FA in
  voorbereiding). Geen enkele concurrent biedt dit behalve de self-hosters
  (Traccar, OpenGTS, GpsGate On-site, Wialon Local).
- **Hardware:** bewust smal (Teltonika FMC920 via eigen AVL-listener +
  mobiele app via API-keys). Traccar/Wialon/GpsGate ondersteunen dezelfde
  FMC920 én duizenden andere modellen — de smalle keuze is een bewuste
  architectuurkeuze, maar tegelijk een verkoopbeperking.

### Waar het systeem achterloopt

| Gebied | Concurrentie | Eigen situatie (bron: STATUS.md) |
|---|---|---|
| Protocol-/hardwarebreedte | Traccar 200+ protocollen, Wialon 4.100+ devices | Alleen Teltonika codec 8/8E (codec 16 = PLANNED #13); geen uitgaande commando's/DOUT1 (#11) |
| Rapportage | Geplande rapporten, PDF, IFTA, sluitende NL-rittenregistratie (FleetGO 10-jaar-bewaar) | **CSV-export**; geen geplande/scheduled reports |
| Rijgedrag/brandstof/CAN | Geotab/Wialon/Samsara diep (CAN, foutcodes, FLS, brandstofkaart) | Alleen snelheid/geofence/uren-alerts uit AVL |
| Notificatiekanalen | Push, e-mail, SMS bij alle enterprise | In-app notificaties; mobiele app APK is **debug-signed** (#10) |
| Publieke API/integraties | REST-API's + webhooks + partnermarktplaats bij alle toppers | Interne API met API-keys; geen publieke API-docs |
| Maturity/ops | SLA's, 24/7 support, multi-tenant | Eén VPS, handmatige runbook-deploys, bekende deploy-valkuilen (STATUS: tar-missende mappen, health-check) |
| Compliance | ELD/tachograaf/CO₂ (enterprise), NL-fiscale rittenregistratie (FleetGO/Cartracker/Webfleet) | Niet ingevuld |
| Multi-tenancy/schaal | Wialon 4M+ voertuigen, Samsara enterprise | 10–80 apparaten (bewust doel); één tenant |

### Onderscheidend vermogen (eerlijk balans)

1. **€0 licentiekosten + volledige datacontrole** — het enige combineerbare
   "self-hosted + Nederlands mkb-workflow"-aanbod in dit segment (Traccar heeft
   de workflow niet, NL-spelers hebben geen self-hosting).
2. **Taken + documenten + personen** naast tracking: meer "operationeel
   beheer" dan pure trackers.
3. **Eén unified tracker-model** (hardware-IMEI én mobiele app met
   auto-registration/verify/revoke) — bij concurrenten zijn dat twee gescheiden
   werelden (hardware-unit vs. driver-app).
4. **Transparantie over de keten**: developer-pagina (metrics, API-fouten,
   serverlogs) is bij geen enkele concurrent als klantfeature zichtbaar.

---

## 6. Lesovername: 5 concrete dingen van de concurrentie

1. **Rapportage naar "sluitende rittenregistratie + geplande rapporten"** —
   *bron: FleetGO, Cartracker, Webfleet, Geotab.*
   NL-markt (doelgroep!) koopt primair **fiscaal sluitende rittenregistratie
   met 10-jaar-bewaartermijn** en automatisch per e-mail gestuurde
   rapporten (CSV → PDF). Nu is er alleen handmatige CSV-export. Dit is de
   kortste weg naar verkoopbaarheid in NL en de belangrijkste feature-gap.
2. **Brede ingest-laag (MQTT/HTTP-push + codec 16) naast de eigen AVL-listener**
   — *bron: Traccar (200+ protocollen), Wialon (4.100+ devices), GpsGate
   (alle merken).*
   Niet alles zelf decoderen: een generieke MQTT-/HTTP-push-ingest (zoals
   OwnTracks/Traccar doen) maakt "breng je eigen tracker mee" mogelijk en
   verlaagt de lock-in op Teltonika. Codec 16 en uitgaande commando's staan
   al als #11/#13 in de roadmap.
3. **Publieke REST-API met documentatie + webhooks** — *bron: Geotab (JSON-RPC
   + SDK), Samsara (REST + webhooks), Wialon (API/SDK), Webfleet
   (WEBFLEET.connect).*
   Alle serieuze concurrenten verkopen integraties als kernwaarde (ERP,
   planning, boekhouding). Nu is er alleen interne API-key-ingest; een
   gedocumenteerde read-API + webhooks (bijv. "geofence-entered") opent
   partners/koppelingen zonder de core te wijzigen.
4. **Notificatiekanalen verbreden: push + e-mail (+ SMS-optioneel) en een
   store-ready mobiele app** — *bron: Samsara, Motive, Verizon Connect (push/
   e-mail/SMS), FleetGO (berichten).*
   Nu in-app only en een **debug-signed APK** (#10). Release-signing +
   e-maildigest voor alerts (bv. "dagelijkse overschrijdingen") verhoogt de
   waarnemingskwaliteit sterk bij minimale inspanning.
5. **Voertuigdiagnostics/rijgedrag als tweede datalaag (CAN/OBD + rijgedrag-
   scores)** — *bron: Geotab (diepste CAN-integratie), Wialon (eco-driving,
   FLS), Samsara/Motive (safety-scores).*
   De FMC920 levert via AVL al accelerometer-/behaviour- en brandstof-/IO-
   data; een rijgedrag-score (harsh braking/acceleration, idling) en
   onderhoudsinterval-waarschuwingen zijn met de bestaande data te bouwen en
   zijn de nummer 1 enterprise-functie die nu ontbreekt.

*(Bonus, laaghangend: **onderhoudslast verlagen via CI/CD + containerisatie** —
de deploy-valkuilen uit STATUS.md (tar-missende mappen, 404-ingest) zijn
precies wat Traccar-gebruikers nooit meemaken doordat releases geautomatiseerd
zijn; de CI-pipeline staat al als #14 gepland.)*

---

## 7. Conclusie

Het eigen GPS Manager onderscheidt zich in een markt van $7–60 per voertuig
per maand door **nul licentiekosten, volledige datadiënt op eigen VPS en een
Nederlands mkb-workflow-verhaal (taken, documenten, personen) dat noch bij
de open-source-spelers (Traccar/OpenGTS) noch bij de NL-cloudspelers
(FleetGO/Cartracker) volledig beschikbaar is** — het enige zelf-hosted
alternatief met operationeel beheer erbij voor 10–80 apparaten. Aan de andere
kant loopt het duidelijk achter op rapportage (geplande/JSON-lichte
rittenregistratie), hardware-/protocolbreedte, notificatiekanalen, publieke
API, voertuigdiagnostics en de operationele volwassenheid (CI, SLA,
multi-tenant) die de grote spelers als vanzelfsprekend meeleveren.

De slimste positionering is dus niet "concurreren op features" maar op
**eigendom, kosten en NL-conformiteit**: binnen 10–80 apparaten kost het
systeem €0 licentie waar de concurrentie €840–37.440 per jaar vraagt (80 ×
€7–39/maand), mét data in eigen beheer. De top-5 om die positie te
verdedigen: (1) sluitende/planne NL-rittenregistratie + PDF-rapporten,
(2) MQTT/HTTP-push-ingest + codec 16, (3) publieke API + webhooks,
(4) push/e-mail-notificaties + release-signed app, (5) rijgedrag/CAN-tweede
datalaag — plus geautomatiseerde deploy (CI) om de eigen onderhoudslast te
verlagen.

---

## 8. Bronnenlijst (alle URL's)

**Open source**
- Traccar: https://www.traccar.org/ · https://www.traccar.org/pricing/ ·
  https://www.traccar.org/devices/ · https://github.com/traccar/traccar ·
  https://traccar.org/traccar-alternatives ·
  https://traccar.org/managed-vs-self-hosted
- OpenGTS: http://www.opengts.org/
- OwnTracks: https://owntracks.org/ · https://selfhosting.sh/apps/owntracks ·
  https://aiqconnect.com/open-source-gps-tracking-software

**Platform / commercial**
- GpsGate: https://gpsgate.com/pricing ·
  https://gpsgate.com/products/gpsgate_server ·
  https://routly.app/blog/gpsgate-alternative
- Wialon: https://wialon.com/en/pricing · https://wialon.com/ ·
  https://wialon.com/en/gps-hardware/auto/teltonika-fmc920 ·
  https://checkthat.ai/brands/wialon ·
  https://wialon.com/en/case-studies/smarter-traffic-control-solutions-netherlands

**Enterprise-cloud**
- Geotab: https://geotab.com/software-packages ·
  https://tech.co/fleet-management/geotab-review-fleet-management ·
  https://itqlick.com/mygeotab ·
  https://developers.geotab.com/myGeotab/introduction/ ·
  https://geotab.com/blog/mygeotab-api-adapter
- Samsara: https://www.samsara.com/pricing ·
  https://airpinpoint.com/compare/samsara-pricing ·
  https://spotsaas.com/blog/samsara-pricing ·
  https://smartsourceguide.com/fleet-tracking/samsara-pricing
- Verizon Connect: https://www.verizonconnect.com/ ·
  https://tech.co/fleet-management/verizon-connect-reveal-review ·
  https://techradar.com/reviews/verizon-connect ·
  https://fleetopsclub.com/software/verizon-connect/pricing ·
  https://makerstack.co/reviews/verizon-connect-review
- Webfleet/TomTom: https://www.webfleet.com/ ·
  https://itqlick.com/tomtom-webfleet ·
  https://expertsure.com/uk/vehicle-tracking/webfleet-review ·
  https://webfleet.com/nl_nl/webfleet/products/business-integration ·
  https://portals.webfleet.com/s/article/How-to-apply-for-WEBFLEET-connect
- Motive: https://gomotive.com/ ·
  https://fleetopsclub.com/software/motive/pricing ·
  https://airpinpoint.com/compare/samsara-vs-motive ·
  https://fleettechguide.com/fleet-management-telematics/motive-review-2026-runner-up-pick-for-eld-first-fleets-and-driver-workflow

**Nederlandse markt**
- FleetGO: https://fleetgo.nl/ · https://fleetgo.nl/track-en-trace-systeem/ ·
  https://fleetgo.nl/blog/wat-kost-fleetmanagement-software ·
  https://softwarewatcher.nl/fleetgo ·
  https://fleetgo.nl/blog/wat-kost-een-professioneel-rittenregistratiesysteem-gemiddeld ·
  https://terpstudio.nl/integraties/fleetgo
- Cartracker: https://cartracker.nl/prijzen ·
  https://cartracker.nl/voertuigvolgsysteem ·
  https://fleettrackholland.nl/gps-tracker-bedrijfsauto-vergelijken-2026 ·
  https://boekhouder.nl/rittenregistratie/auto-van-de-zaak
- Navirec: https://navirec.myshopify.com/pages/gps-tracking-for-delivery-service-fleets ·
  https://navirec.myshopify.com/en-eu/blogs/news/gps-tracker-contracts-explained ·
  https://navirec.myshopify.com/pages/navirec-vs-spytec
- Fleet Track Holland (prijsreferentie): https://www.fleettrackholland.nl/prijzen/

**Hardware/context**
- Teltonika codec: https://wiki.teltonika-gps.com/view/Codec ·
  https://trackiber.com/en/content/21-protocolo ·
  https://telemify.io/blog/teltonika-traccar-integration-test
- Eigen context: `README.md`, `docs/STATUS.md` (bron van waarheid feature-status)
