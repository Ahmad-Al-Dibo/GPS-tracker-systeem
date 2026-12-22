// Bepaalt het client-IP voor rate-limiting en logging.
//
// Betrouwbaarheid: de directe proxy (nginx) zet `X-Real-IP` op de echte
// peer-addr en voegt bij `X-Forwarded-For` de echte addr ACHTERAAN toe.
// De eerste XFF-elementen zijn client-gecontroleerd (spoofbaar) en mogen
// NIET gebruikt worden — dat maakte de login-rate-limit eerder volledig
// omzeilbaar (zie docs/audits/CODE-REVIEW-2026-11-19.md #1).
//
// Volgorde: x-real-ip → laatste XFF-element → "unknown".
import type { NextRequest } from "next/server";

export function clientIp(req: NextRequest): string {
  const real = req.headers.get("x-real-ip");
  if (real) return real.trim();

  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) {
    const hops = fwd.split(",").map((h) => h.trim()).filter(Boolean);
    const last = hops[hops.length - 1];
    if (last) return last;
  }

  return "unknown";
}
