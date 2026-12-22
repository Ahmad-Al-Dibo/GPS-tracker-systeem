// Server-metrics voor de developer-pagina (alleen server-side).
// Platform-onafhankelijk waar mogelijk; Linux-specifieke onderdelen (df,
// systemctl, journalctl) vallen netjes terug op null/leeg op Windows-dev.
import os from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export type ServerMetrics = {
  collectedAt: string;
  hostname: string;
  platform: string;
  nodeVersion: string;
  uptimeS: number;
  loadAvg: number[] | null;
  cpu: {
    model: string;
    cores: number;
    usagePercent: number | null;
  };
  memory: {
    totalMb: number;
    usedMb: number;
    freeMb: number;
    usagePercent: number;
    processRssMb: number;
  };
  disk: { totalGb: number; usedGb: number; usagePercent: number } | null;
  services: Record<string, string>;
  gpsTcp: { status: string; openConnections?: number; knownDevices?: number } | null;
};

async function cpuUsagePercent(): Promise<number | null> {
  const sample = () =>
    os.cpus().map((c) => {
      const t = c.times;
      return { idle: t.idle, total: t.user + t.nice + t.sys + t.idle + t.irq };
    });
  const a = sample();
  await new Promise((r) => setTimeout(r, 400));
  const b = sample();
  let idleDelta = 0;
  let totalDelta = 0;
  for (let i = 0; i < a.length; i++) {
    idleDelta += b[i].idle - a[i].idle;
    totalDelta += b[i].total - a[i].total;
  }
  if (totalDelta <= 0) return null;
  return Math.round((1 - idleDelta / totalDelta) * 1000) / 10;
}

async function diskUsage(): Promise<ServerMetrics["disk"]> {
  if (process.platform !== "linux") return null;
  try {
    const { stdout } = await execFileAsync("df", ["-P", "/"], { timeout: 3000 });
    const line = stdout.trim().split("\n").pop() ?? "";
    const parts = line.split(/\s+/);
    const totalKb = Number(parts[1]);
    const usedKb = Number(parts[2]);
    const pct = Number(String(parts[5]).replace("%", ""));
    if (!Number.isFinite(totalKb) || !Number.isFinite(usedKb)) return null;
    return {
      totalGb: Math.round((totalKb / 1024 / 1024) * 10) / 10,
      usedGb: Math.round((usedKb / 1024 / 1024) * 10) / 10,
      usagePercent: Number.isFinite(pct) ? pct : Math.round((usedKb / totalKb) * 100),
    };
  } catch {
    return null;
  }
}

const SERVICE_UNITS = ["gps-web", "gps-tcp", "gps-jobs", "nginx", "postgresql"];

async function serviceStatus(): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  if (process.platform !== "linux") {
    for (const u of SERVICE_UNITS) out[u] = "n.v.t. (dev)";
    return out;
  }
  await Promise.all(
    SERVICE_UNITS.map(async (u) => {
      try {
        const { stdout } = await execFileAsync("systemctl", ["is-active", u], {
          timeout: 3000,
        });
        out[u] = stdout.trim();
      } catch (err) {
        // systemctl geeft exit != 0 voor inactive/failed — stdout bevat de status.
        const e = err as { stdout?: string };
        out[u] = (e.stdout ?? "").trim() || "onbekend";
      }
    })
  );
  return out;
}

async function gpsTcpHealth(): Promise<ServerMetrics["gpsTcp"]> {
  const url = process.env.GPS_TCP_HEALTH_URL;
  if (!url) return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(2500) });
    if (!res.ok) return { status: `http ${res.status}` };
    const body = (await res.json()) as {
      status?: string;
      openConnections?: number;
      knownDevices?: number;
    };
    return {
      status: body.status ?? "ok",
      openConnections: body.openConnections,
      knownDevices: body.knownDevices,
    };
  } catch {
    return { status: "onbereikbaar" };
  }
}

export async function collectMetrics(): Promise<ServerMetrics> {
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedMem = totalMem - freeMem;
  const cpus = os.cpus();
  const [usage, disk, services, gpsTcp] = await Promise.all([
    cpuUsagePercent(),
    diskUsage(),
    serviceStatus(),
    gpsTcpHealth(),
  ]);
  return {
    collectedAt: new Date().toISOString(),
    hostname: os.hostname(),
    platform: `${process.platform} ${os.release()}`,
    nodeVersion: process.version,
    uptimeS: Math.round(os.uptime()),
    loadAvg: process.platform === "linux" ? os.loadavg().map((n) => Math.round(n * 100) / 100) : null,
    cpu: {
      model: cpus[0]?.model ?? "onbekend",
      cores: cpus.length,
      usagePercent: usage,
    },
    memory: {
      totalMb: Math.round(totalMem / 1024 / 1024),
      usedMb: Math.round(usedMem / 1024 / 1024),
      freeMb: Math.round(freeMem / 1024 / 1024),
      usagePercent: Math.round((usedMem / totalMem) * 100),
      processRssMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
    },
    disk,
    services,
    gpsTcp,
  };
}
