// Gedeelde locatie-serialisatie (audit D10): de ISO-conversies + isExpired-
// afleiding stonden gekopieerd in GET /api/locations (inline) en
// GET/PATCH /api/locations/[id] (lokale serialize()).

type SerializableLocation = {
  type: string;
  startsAt: Date | null;
  expiresAt: Date | null;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  [key: string]: unknown;
};

/**
 * Serialiseert één locatie voor JSON: datums → ISO-strings + `isExpired`
 * (alleen temporary: verlopen of nog niet begonnen).
 */
export function serializeLocation<T extends SerializableLocation>(
  l: T,
  now: Date = new Date()
) {
  return {
    ...l,
    startsAt: l.startsAt?.toISOString() ?? null,
    expiresAt: l.expiresAt?.toISOString() ?? null,
    deletedAt: l.deletedAt?.toISOString() ?? null,
    createdAt: l.createdAt.toISOString(),
    updatedAt: l.updatedAt.toISOString(),
    isExpired:
      l.type === "temporary" &&
      ((l.expiresAt != null && l.expiresAt.getTime() <= now.getTime()) ||
        (l.startsAt != null && l.startsAt.getTime() > now.getTime())),
  };
}
