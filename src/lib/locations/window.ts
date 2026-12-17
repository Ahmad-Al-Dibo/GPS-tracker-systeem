// Gedeelde venster-validatie voor locaties (audit D8/B32).
// Post /api/locations, PATCH /api/locations/[id] en POST /api/locations/batch
// kenden (deels) dezelfde regels voor temporary-locaties; de batch-route
// miste ze volledig → een temporary locatie ZONDER vervaldatum kwam in de DB
// en werd volgens activeLocationWhere permanent "actief".

export type LocationWindowInput = {
  type: string;
  startsAt: Date | null;
  expiresAt: Date | null;
};

/**
 * Valideert de geldigheidsvenster-regels voor één locatie.
 * Retourneert een foutmelding bij ongeldige invoer, anders null.
 *
 * Regels:
 *  - temporary vereist een expiresAt;
 *  - startsAt mag niet na expiresAt liggen;
 *  - `requireFutureExpiry` (aanmaken): vervaldatum moet in de toekomst liggen
 *    — bewust NIET bij bewerken, anders kan een bestaande verlopen locatie
 *    nooit meer worden aangepast.
 */
export function validateLocationWindow(
  input: LocationWindowInput,
  opts: { requireFutureExpiry?: boolean } = {}
): string | null {
  const { type, startsAt, expiresAt } = input;
  if (type === "temporary" && !expiresAt) {
    return "Tijdelijke locatie vereist een vervaldatum";
  }
  if (
    opts.requireFutureExpiry &&
    type === "temporary" &&
    expiresAt &&
    expiresAt.getTime() <= Date.now()
  ) {
    return "Vervaldatum moet in de toekomst liggen";
  }
  if (startsAt && expiresAt && startsAt > expiresAt) {
    return "Startdatum ligt na de vervaldatum";
  }
  return null;
}
