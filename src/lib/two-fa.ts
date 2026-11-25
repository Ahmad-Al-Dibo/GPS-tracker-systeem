// Twee-factor-authenticatie (TOTP, RFC 6238/4648) — bewust zonder
// externe TOTP-library: node:crypto (HMAC-SHA1) + eigen base32.
// Bevat ook de pending-login-token (HMAC over de bcrypt-hash van de
// gebruiker, zodat een token alleen geldt ná een geslaagde wachtwoord-
// check en niet zelf te forgeren is) en eenmalige backup-codes.
import { createHmac, createHash, randomBytes, timingSafeEqual } from "node:crypto";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"; // RFC 4648, geen 0/1/8/9
const TOKEN_TTL_MS = 10 * 60_000; // pending2FA-token geldig10 minuten

/** Bytes → base32 zonder padding (zoals authenticator-apps tonen). */
export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

/** base32 → bytes (ontvangt met of zonder padding/spaties/kleine letters). */
export function base32Decode(input: string): Buffer {
  const clean = input.replace(/=+$/g, "").replace(/[\s-]/g, "").toUpperCase();
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = ALPHABET.indexOf(ch);
    if (idx === -1) throw new Error("ongeldig base32-teken");
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** Nieuwe geheime sleutel (160-bit, zoals gebruikelijk bij TOTP). */
export function generateTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

/** HOTP (RFC 4226):6 cijfers uit HMAC-SHA1 over de teller. */
function hotp(key: Buffer, counter: number): string {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const h = createHmac("sha1", key).update(buf).digest();
  const offset = h[h.length - 1] & 0x0f;
  const bin =
    ((h[offset] & 0x7f) << 24) |
    (h[offset + 1] << 16) |
    (h[offset + 2] << 8) |
    h[offset + 3];
  return String(bin % 1_000_000).padStart(6, "0");
}

/** TOTP-code voor een moment (nu of een testtijd), tijdvenster30 seconden. */
export function totpAt(secretBase32: string, atMs: number = Date.now()): string {
  const counter = Math.floor(atMs / 30_000);
  return hotp(base32Decode(secretBase32), counter);
}

/**
 * Verifieer een ingevoerde code met±1 venster (30s vóór/nu/na) — dat vangt
 * klokverschil en de overgang rond een nieuwe periode.
 */
export function verifyTotp(secretBase32: string, token: string, atMs: number = Date.now()): boolean {
  const code = token.replace(/\D/g, "");
  if (code.length !== 6) return false;
  const counter = Math.floor(atMs / 30_000);
  const key = base32Decode(secretBase32);
  for (const c of [counter - 1, counter, counter + 1]) {
    if (c < 0) continue;
    const expected = hotp(key, c);
    const a = Buffer.from(expected);
    const b = Buffer.from(code);
    if (a.length === b.length && timingSafeEqual(a, b)) return true;
  }
  return false;
}

/** otpauth-URI voor de QR-code (Authenticator-apps herkennen dit). */
export function otpauthURI(secretBase32: string, accountName: string, issuer = "GPS Manager"): string {
  const label = encodeURIComponent(`${issuer}:${accountName}`);
  return `otpauth://totp/${label}?secret=${secretBase32}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

/** Aantal eenmalige backup-codes; opgeslagen als SHA-256-hashes. */
export const BACKUP_CODE_COUNT = 8;

export function generateBackupCodes(): { codes: string[]; hashes: string[] } {
  const codes: string[] = [];
  const hashes: string[] = [];
  while (codes.length < BACKUP_CODE_COUNT) {
    const raw = base32Encode(randomBytes(5)).slice(0, 8); //8 tekens
    const code = `${raw.slice(0, 4)}-${raw.slice(4)}`;
    codes.push(code);
    hashes.push(hashBackupCode(code));
  }
  return { codes, hashes };
}

/** SHA-256 van een backup-code (genormaliseerd: hoofdletters, geen streepje). */
export function hashBackupCode(code: string): string {
  const normalized = code.replace(/[\s-]/g, "").toUpperCase();
  return createHash("sha256").update(normalized).digest("hex");
}

/** Constant-time vergelijking van een ingevoerde code tegen de hash-lijst.
 *  Retourneert de index van de match (voor verwijderen = eenmalig gebruik). */
export function matchBackupCode(code: string, hashes: string[]): number | null {
  const given = hashBackupCode(code);
  let found: number | null = null;
  hashes.forEach((h, i) => {
    const a = Buffer.from(given);
    const b = Buffer.from(h);
    if (a.length === b.length && timingSafeEqual(a, b)) found = i;
  });
  return found;
}

// ── Pending2FA-token (tweede stap van de login) ─────────────────────────
// Constructie: base64url(userId.expiryMs).base64url(hmac) waarbij de HMAC
// getekend wordt met de bcrypt-hash van de gebruiker. Zo kan het token niet
// zelf verzonnen worden zonder het wachtwoord, en vervalt het na10 minuten.

function sign(userId: string, expiryMs: number, passwordHash: string): string {
  return createHmac("sha256", passwordHash)
    .update(`${userId}.${expiryMs}`)
    .digest("base64url");
}

export function createPendingToken(userId: string, passwordHash: string, ttlMs = TOKEN_TTL_MS): string {
  const expiry = Date.now() + ttlMs;
  return `${Buffer.from(userId).toString("base64url")}.${expiry}.${sign(userId, expiry, passwordHash)}`;
}

/** Retourneert userId als het token geldig is (juiste handtekening + niet
 *  verlopen), anders null. */
export function readPendingToken(token: string, passwordHash: string): string | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  let userId: string;
  let expiry: number;
  try {
    userId = Buffer.from(parts[0], "base64url").toString("utf8");
    expiry = Number(parts[1]);
  } catch {
    return null;
  }
  if (!Number.isFinite(expiry) || expiry < Date.now()) return null;
  const expected = sign(userId, expiry, passwordHash);
  const a = Buffer.from(parts[2]);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return userId;
}
