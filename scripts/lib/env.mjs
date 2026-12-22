// Gedeelde .env-lader voor scripts (audit D20): het identieke
// `readFileSync(new URL("../.env"...))`-blok stond in 11 scripts gekopieerd.
import { readFileSync } from "node:fs";

/** Laadt ../../.env in process.env — alleen waarden die nog niet gezet zijn. */
export function loadEnv() {
  try {
    const env = readFileSync(new URL("../../.env", import.meta.url), "utf8");
    for (const line of env.split(/\r?\n/)) {
      const m = line.match(/^([A-Z_]+)="?(.*?)"?\s*$/);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
    }
  } catch {}
}
