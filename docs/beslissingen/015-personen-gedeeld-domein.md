# Beslissing 015 — Personen (en bijvangst: geofences/regels) als gedeeld domein

**Datum:** 2026-12-17
**Status:** vastgelegd
**Bron:** code-audit 2026-12-17, bevinding B22 (`docs/audits/2026-12-17-code-audit-duplicaties-en-fouten.md`)

## Context

De audit stelde vast dat `Person` **geen eigenaarskolom** heeft
(`prisma/schema.prisma`, model `Person`) en dat `/api/persons/[id]` (PATCH,
DELETE) en `/api/entities/bulk-delete` geen eigenaarscontrole uitvoeren: elke
ingelogde gebruiker kan elke persoon bewerken/verwijderen. elders wordt
tenancy wél afgedwongen (voertuigen, apparaten, routes, locaties, API-keys).
Dat botst schijnbaar met de multi-tenancy elders en was nergens vastgelegd.

## Keuze

**Personen blijven een gedeeld domein** (bewust, niet per-tenant):

- Personen zijn de **contact-/chauffierkant** van het wagenpark en worden
  binnen één organisatie door meerdere rollen gebruikt (admin koppelt,
  gebruiker ziet koppelingen op eigen voertuigen). Per-tenant personen zou
  betekenen dat twee gebruikers van dezelfde organisatie elkaars
  chauffiers niet meer kunnen koppelen.
- De **gevolgen van wijzigingen** zijn wel afgeschermd waar het om
  tenant-data gaat: koppelingen (`vehicle-persons`) controleren wél of het
  voertuig van de aanroeper is (IDOR-fix, zie `test-authz`), en de
  prullenbak-filter toont niet-admins alleen eigen voertuigen.
- **Geofences** zijn admin-only (beheer) en **regels** zijn leesbaar door
  iedereen maar alleen admin-wijzigbaar — dat blijft zo.

## Gevolgen

- Geen `ownerUserId`-migratie nodig voor `Person`; `createdById`-achtige
  velden blijven weg tenzij hieronder herzien.
- Bulk-delete op personen valt onder hetzelfde gedeelde-domein-uitgangspunt.

## Wanneer herzien

Als het platform ooit **meerdere organisaties** (multi-tenant SaaS) gaat
bedienen, moet dit besluit opnieuw: dan `ownerUserId`/`organizationId` op
`Person` + tenancy-guard in `persons/[id]` en `entities/bulk-delete`, met een
data-migratie voor bestaande rijen.
