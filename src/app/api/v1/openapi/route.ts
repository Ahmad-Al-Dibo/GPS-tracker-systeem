// OpenAPI 3.0-spec voor de publieke API v1 (feature 4.9) — publiek
// bereikbaar zodat derden de documentatie kunnen laden zonder key.
import { NextResponse } from "next/server";
import { V1_SCOPES } from "@/lib/api-keys";

const errorSchema = {
  type: "object",
  properties: {
    error: {
      type: "object",
      properties: {
        code: { type: "string" },
        message: { type: "string" },
      },
      required: ["code", "message"],
    },
  },
};

const pageParams = [
  {
    name: "cursor",
    in: "query",
    required: false,
    schema: { type: "string" },
    description: "Cursor van het vorige antwoord (nextCursor) voor de volgende pagina.",
  },
  {
    name: "limit",
    in: "query",
    required: false,
    schema: { type: "integer", minimum: 1, maximum: 200, default: 50 },
  },
];

export async function GET() {
  return NextResponse.json({
    openapi: "3.0.3",
    info: {
      title: "GPS Manager API v1",
      version: "1.0.0",
      description:
        "Publieke, key-authenticeerde API voor derden (TMS, boekhouding, meldcentrale). " +
        "Authenticatie via de header `X-API-Key`; elke key heeft scopes. " +
        "Rate-limit: 600 aanroepen per uur per key. " +
        "Fouten hebben altijd de vorm `{ error: { code, message } }`.",
    },
    servers: [{ url: "/api/v1" }],
    security: [{ apiKey: [] }],
    components: {
      securitySchemes: {
        apiKey: { type: "apiKey", in: "header", name: "X-API-Key" },
      },
      schemas: {
        Error: errorSchema,
        Vehicle: {
          type: "object",
          properties: {
            id: { type: "string", format: "uuid" },
            name: { type: "string" },
            displayName: { type: "string", nullable: true },
            licensePlate: { type: "string", nullable: true },
            brand: { type: "string", nullable: true },
            vehicleType: { type: "string", nullable: true },
            operationalStatus: {
              type: "string",
              enum: ["in_bedrijf", "onderhoud", "stilgezet", "afgeschreven", "beschikbaar"],
            },
            operationalStatusLabel: { type: "string" },
            isActive: { type: "boolean" },
            latitude: { type: "number", nullable: true },
            longitude: { type: "number", nullable: true },
            speedMps: { type: "number", nullable: true },
            currentKm: { type: "number", nullable: true },
            totalDistanceKm: { type: "number", nullable: true },
            lastSeenAt: { type: "string", format: "date-time" },
            createdAt: { type: "string", format: "date-time" },
          },
        },
        Event: {
          type: "object",
          properties: {
            id: { type: "string", format: "uuid" },
            severity: { type: "string", enum: ["info", "warning", "critical"] },
            status: {
              type: "string",
              enum: ["new", "under_review", "resolved", "dismissed"],
            },
            startTime: { type: "string", format: "date-time" },
            endTime: { type: "string", format: "date-time", nullable: true },
            measuredValue: { type: "number", nullable: true },
            threshold: { type: "number", nullable: true },
            latitude: { type: "number", nullable: true },
            longitude: { type: "number", nullable: true },
            durationSec: { type: "integer", nullable: true },
            ruleName: { type: "string", nullable: true },
            vehicle: {
              type: "object",
              properties: {
                id: { type: "string", format: "uuid" },
                name: { type: "string" },
                displayName: { type: "string", nullable: true },
              },
            },
            createdAt: { type: "string", format: "date-time" },
          },
        },
      },
    },
    paths: {
      "/vehicles": {
        get: {
          summary: "Voertuigen ophalen",
          description: `Scope: \`${V1_SCOPES[0]}\`. Cursor-paginatie op createdAt (aflopend).`,
          parameters: pageParams,
          responses: {
            "200": {
              description: "Pagina met voertuigen",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      data: { type: "array", items: { $ref: "#/components/schemas/Vehicle" } },
                      nextCursor: { type: "string", nullable: true },
                    },
                  },
                },
              },
            },
            "401": { description: "Ongeldige of ontbrekende key", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
            "403": { description: "Onvoldoende scope", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
            "429": { description: "Rate-limit bereikt", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
          },
        },
      },
      "/vehicles/{id}": {
        get: {
          summary: "Voertuig-detail",
          description: `Scope: \`${V1_SCOPES[0]}\`.`,
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
          responses: {
            "200": { description: "Voertuig", content: { "application/json": { schema: { $ref: "#/components/schemas/Vehicle" } } } },
            "404": { description: "Niet gevonden", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
          },
        },
      },
      "/events": {
        get: {
          summary: "Regel-overtredingen (events) ophalen",
          description: `Scope: \`${V1_SCOPES[1]}\`. Cursor-paginatie op startTime (aflopend).`,
          parameters: [
            ...pageParams,
            { name: "severity", in: "query", required: false, schema: { type: "string", enum: ["info", "warning", "critical"] } },
            { name: "status", in: "query", required: false, schema: { type: "string", enum: ["new", "under_review", "resolved", "dismissed"] } },
            { name: "vehicleId", in: "query", required: false, schema: { type: "string", format: "uuid" } },
          ],
          responses: {
            "200": {
              description: "Pagina met events",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      data: { type: "array", items: { $ref: "#/components/schemas/Event" } },
                      nextCursor: { type: "string", nullable: true },
                    },
                  },
                },
              },
            },
            "400": { description: "Ongeldige filter", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
            "403": { description: "Onvoldoende scope", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
          },
        },
      },
    },
  });
}
