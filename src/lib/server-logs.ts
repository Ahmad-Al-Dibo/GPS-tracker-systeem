// Serverlog-toegang voor de developer-pagina (alleen server-side).
// Twee bronnen op de productieserver:
//   - journalctl: terminal-logs van de services (gps-web/gps-tcp/gps-jobs) +
//     Next.js request-regels (methode, pad, status);
//   - nginx access-log: elke HTTP-request met methode/pad/status → fouten (>=400)
//     zijn de "API-fouten GET/POST"-tabel.
// Op Windows-dev zijn beide bronnen niet beschikbaar; de API's melden dat netjes
// (available=false) zodat de pagina de in-app foutenring toont als fallback.
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export type LogLine = {
  at: string | null;
  source: string;
  level: string | null;
  message: string;
};

export type ApiErrorLine = {
  at: string | null;
  method: string;
  path: string;
  status: number;
  detail: string;
};

const UNITS = ["gps-web", "gps-tcp", "gps-jobs"] as const;
export type Unit = (typeof UNITS)[number] | "all";

/** Laatste `lines` journal-regels (nieuwste onderaan). */
export async function readJournal(
  unit: Unit,
  lines: number
): Promise<{ available: boolean; reason?: string; lines: LogLine[] }> {
  if (process.platform !== "linux") {
    return { available: false, reason: "journalctl alleen beschikbaar op de Linux-server", lines: [] };
  }
  const args = [
    ...(unit === "all" ? UNITS.flatMap((u) => ["-u", u]) : ["-u", unit]),
    "-n",
    String(Math.min(Math.max(lines, 1), 1000)),
    "--no-pager",
    "-o",
    "short-iso",
  ];
  try {
    const { stdout } = await execFileAsync("journalctl", args, { timeout: 5000, maxBuffer: 4 * 1024 * 1024 });
    const parsed: LogLine[] = stdout.split("\n").filter(Boolean).slice(-lines).map((raw) => {
      // short-iso: "2026-11-20T17:14:41+0100 host unit[pid]: message"
      const m = raw.match(/^(\S+)\s+\S+\s+[^:]+:\s?(.*)$/);
      const at = m?.[1] ?? null;
      const message = m?.[2] ?? raw;
      let level: string | null = null;
      if (message.startsWith("{")) {
        try {
          const obj = JSON.parse(message) as { level?: string };
          level = obj.level ?? null;
        } catch {
          // niet-JSON; laat staan
        }
      }
      return { at, source: unit, level, message };
    });
    return { available: true, lines: parsed };
  } catch (err) {
    const e = err as { stderr?: string; message: string };
    return {
      available: false,
      reason: (e.stderr ?? e.message).trim().split("\n").pop() ?? "journalctl mislukt",
      lines: [],
    };
  }
}

const NGINX_ACCESS_LOG = "/var/log/nginx/access.log";

/**
 * API-fouten uit de nginx access-log (gecombineerd formaat):
 *   IP - - [ts] "METHOD /pad HTTP/1.1" status size ...
 * Alleen status >= 400. Nieuwste eerst.
 */
export async function readNginxApiErrors(
  lines: number
): Promise<{ available: boolean; reason?: string; errors: ApiErrorLine[] }> {
  if (process.platform !== "linux") {
    return { available: false, reason: "nginx access-log alleen beschikbaar op de Linux-server", errors: [] };
  }
  try {
    // Lees de laatste regels zonder alles te parsen (log kan groot zijn).
    const { stdout } = await execFileAsync(
      "tail",
      ["-n", String(Math.min(Math.max(lines, 1), 2000)), NGINX_ACCESS_LOG],
      { timeout: 5000, maxBuffer: 4 * 1024 * 1024 }
    );
    const errors: ApiErrorLine[] = [];
    for (const raw of stdout.split("\n")) {
      const m = raw.match(
        /^(\S+) \S+ \S+ \[([^\]]+)\] "([A-Z]+) (\S+) [^"]+" (\d{3}) (\d+|-)/
      );
      if (!m) continue;
      const status = Number(m[5]);
      if (status < 400) continue;
      errors.push({
        at: parseNginxTime(m[2]),
        method: m[3],
        path: m[4],
        status,
        detail: `${m[1]} · ${m[6]} bytes`,
      });
    }
    return { available: true, errors: errors.reverse() };
  } catch (err) {
    const e = err as { stderr?: string; message: string };
    return {
      available: false,
      reason: (e.stderr ?? e.message).trim().split("\n").pop() ?? "access-log niet leesbaar",
      errors: [],
    };
  }
}

/** "20/Nov/2026:17:14:41 +0100" → ISO (best effort). */
function parseNginxTime(s: string): string | null {
  const parsed = new Date(s);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

/** Next.js request-regels uit de journal voor methode/pad/status-overzicht. */
export function parseRequestLines(lines: LogLine[]): LogLine[] {
  return lines.filter((l) => /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) \//.test(l.message));
}
