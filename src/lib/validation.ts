// Validatie-schemas
import { z } from "zod";

export const loginSchema = z.object({
  identifier: z.string().trim().min(1).max(320),
  password: z.string().min(1).max(256),
});

export const apiKeyCreateSchema = z.object({
  label: z.string().trim().min(1).max(60).default("Default"),
  // Scopes voor de publieke API v1 (feature 4.9); leeg = geen v1-toegang.
  scopes: z
    .array(z.enum(["vehicles:read", "events:read"]))
    .max(5)
    .default([]),
});

export const updateSourceSchema = z.object({
  iconEmoji: z.string().trim().min(1).max(8).optional(),
  displayName: z.string().trim().min(1).max(60).nullable().optional(),
  description: z.string().trim().max(500).nullable().optional(),
});

export const ingestLocationSchema = z.object({
  name: z.string().trim().min(1).max(80),
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
  accuracyMeters: z.number().finite().min(0).max(100_000).nullable().optional(),
  speedMps: z.number().finite().min(0).max(200).nullable().optional(),
  heading: z.number().finite().min(0).max(360).nullable().optional(),
  sampledAt: z.union([z.string(), z.number()]).optional(),
  event_id: z.union([z.string().max(128), z.number().int()]).optional(),
  event_id_alt: z.string().max(128).optional(),
  source: z.string().max(80).optional(),
});

// ── Bulk-ingest (feature 4.8): offline-queue van de mobiele app ─────────────
/** Eén opgespaard GPS-punt (zelfde velden als het single-pad). */
export const ingestBatchPointSchema = z.object({
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
  accuracyMeters: z.number().finite().min(0).max(100_000).nullable().optional(),
  speedMps: z.number().finite().min(0).max(200).nullable().optional(),
  altitude: z.number().finite().min(-1000).max(30000).nullable().optional(),
  heading: z.number().finite().min(0).max(360).nullable().optional(),
  batteryLevel: z.number().int().min(0).max(100).nullable().optional(),
  timestamp: z.union([z.string(), z.number()]).optional(),
});

/** Bulk-zending: max 500 opgespaarde punten per flush (offline-queue). */
export const ingestBatchSchema = z.object({
  installId: z.string().uuid().optional(),
  points: z.array(ingestBatchPointSchema).min(1).max(500),
});

// ── Base-schemas per entiteit (audit D11) ───────────────────────────────────
// Eén velddefinitie per entiteit; create routes gebruiken de base direct,
// PATCH-routes gebruiken `.partial()` en de locatie-batch dezelfde base als
// POST — zo kan een veld (zoals `color`) nooit alleen in één variant ontbreken.

export const personBaseSchema = z.object({
  name: z.string().trim().min(1, "Naam is verplicht").max(120),
  email: z.string().trim().email().max(120).nullable().optional(),
  phone: z.string().trim().max(30).nullable().optional(),
  address: z.string().trim().max(200).nullable().optional(),
  country: z.string().trim().max(60).nullable().optional(),
  zipcode: z.string().trim().max(20).nullable().optional(),
  city: z.string().trim().max(80).nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
});

export const vehicleBaseSchema = z.object({
  name: z.string().trim().min(1, "Naam is verplicht").max(80),
  displayName: z.string().trim().max(80).nullable().optional(),
  licensePlate: z.string().trim().max(20).nullable().optional(),
  brand: z.string().trim().max(60).nullable().optional(),
  vehicleType: z.string().trim().max(60).nullable().optional(),
  color: z.string().trim().max(40).nullable().optional(),
  yearOfBuild: z.number().int().min(1900).max(2100).nullable().optional(),
  chassisNumber: z.string().trim().max(50).nullable().optional(),
  startingKm: z.number().min(0).nullable().optional(),
  vehicleGroup: z.string().trim().max(60).nullable().optional(),
  description: z.string().trim().max(500).nullable().optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
  iconEmoji: z.string().trim().min(1).max(8).default("🚗"),
  trackerSerial: z.string().trim().max(80).nullable().optional(),
  trackerBrand: z.string().trim().max(60).nullable().optional(),
  trackerType: z.string().trim().max(60).nullable().optional(),
  simCardNumber: z.string().trim().max(30).nullable().optional(),
  trackerSource: z.enum(["physical", "app"]).default("app"),
  // Operationele status (feature 4.1) — optioneel: default in_bedrijf.
  operationalStatus: z
    .enum(["in_bedrijf", "onderhoud", "stilgezet", "afgeschreven", "beschikbaar"])
    .optional(),
  // RDW-gegevens (feature 4.13): opgehaald bij kenteken of handmatig.
  apkExpiresAt: z.string().datetime({ offset: true }).nullable().optional(),
  fuelType: z.string().trim().max(60).nullable().optional(),
});

export const locationBaseSchema = z.object({
  name: z.string().trim().min(1, "Naam is verplicht").max(120),
  address: z.string().trim().min(1, "Adres is verplicht").max(300),
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
  geocodeProvider: z.enum(["photon", "nominatim", "manual"]).optional(),
  geocodeLabel: z.string().trim().max(300).nullable().optional(),
  type: z.enum(["permanent", "temporary"]).default("permanent"),
  startsAt: z.string().datetime({ offset: true }).nullable().optional(),
  expiresAt: z.string().datetime({ offset: true }).nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
  color: z.string().trim().max(20).nullable().optional(),
});
