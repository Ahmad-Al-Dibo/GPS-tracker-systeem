// In-app foutenring voor de developer-pagina (level warn/error).
//
// Werkt op elk platform, in tegenstelling tot journalctl/nginx-logs (alleen
// Linux-server). Beperkt tot MAX entries — dit is een debug-buffer, GEEN
// permanente foutenarchivering; de volledige historie staat in de serverlogs
// (journalctl) en de nginx access-log op de productieserver.

export type AppErrorEntry = {
  at: string;
  level: "warn" | "error";
  message: string;
  fields: Record<string, unknown>;
};

const MAX = 500;
const ring: AppErrorEntry[] = [];

export function recordAppError(
  level: "warn" | "error",
  message: string,
  fields: Record<string, unknown> = {}
): void {
  ring.push({ at: new Date().toISOString(), level, message, fields });
  if (ring.length > MAX) ring.shift();
}

/** Nieuwste eerst. */
export function recentAppErrors(limit = 100): AppErrorEntry[] {
  return ring.slice(-limit).reverse();
}
