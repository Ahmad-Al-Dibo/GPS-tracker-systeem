// GET /api/gps-server-config — de WERKELIJKE waarden die de beheerder in de
// Teltonika Configurator moet invullen (domein, publieke poort, protocol).
// Geen geheimen: alleen publieke server-configuratie, dus geen API-keys.
// Auth: admin-only (serverdetails; eerder requireAuth, verscherpt in Phase 5).
import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/api-helpers";

// Standaardpublieke poort = `listen` in deploy/nginx/gps-tcp-stream.conf.
// GPS_PUBLIC_PORT heeft voorrang zodat een afwijkende poort ook in de UI klopt.
const DEFAULT_PUBLIC_PORT = 5556;

export async function GET() {
  const { res } = await requireAdmin();
  if (res) return res;

  const domain = (process.env.GPS_PUBLIC_HOST ?? "").trim();
  const rawProtocol = (process.env.GPS_PUBLIC_PROTOCOL ?? "").trim().toLowerCase();
  const tlsConfigured = Boolean(process.env.GPS_TLS_CERT && process.env.GPS_TLS_KEY);
  const protocol =
    rawProtocol === "tls" || rawProtocol === "tcp"
      ? rawProtocol
      : tlsConfigured
        ? "tls"
        : "tcp";

  const port = Number(
    process.env.GPS_PUBLIC_PORT ?? process.env.GPS_INTERNAL_PORT ?? DEFAULT_PUBLIC_PORT
  );

  return NextResponse.json({
    domain,
    port: Number.isFinite(port) && port > 0 ? port : DEFAULT_PUBLIC_PORT,
    protocol, // "tcp" | "tls"
    codec: "Codec 8 Extended",
    ack: "AVL",
    tlsConfigured,
    appUrl: (process.env.APP_URL ?? "").trim(),
    configured: domain.length > 0,
    sms: domain
      ? `  setparam 2004:${domain};2005:${port};2006:${protocol === "tls" ? 2 : 0}`
      : null,
  });
}
