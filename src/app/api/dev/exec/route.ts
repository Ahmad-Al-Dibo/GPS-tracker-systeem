// POST /api/dev/exec — voert één commando uit de allowlist uit (lib/dev-commands).
// Vereist een geldig unlock-token van /api/dev/unlock (wachtwoord + eventuele
//2FA-code,15 min geldig). Geen vrije shell: execFile met vaste argumenten,
// dus shell-injectie is onmogelijk en alleen deze commando's draaien.
import { NextRequest, NextResponse } from "next/server";
import { execFile } from "node:child_process";
import { requireAdmin } from "@/lib/api-helpers";
import { prisma } from "@/lib/db";
import { readPendingToken } from "@/lib/two-fa";
import { findCommand } from "@/lib/dev-commands";
import { logger } from "@/lib/logger";
import { logAudit } from "@/lib/audit";
import { createRateLimiter } from "@/lib/rate-limit";
import { clientIp } from "@/lib/client-ip";

const WINDOW_MS = 60_000;
const MAX_PER_MINUTE = 30;
const EXEC_TIMEOUT_MS = 15_000;
const MAX_OUTPUT = 120_000; // tekens; grote uitvoer wordt afgekapt
const limiter = createRateLimiter(WINDOW_MS);

export async function POST(req: NextRequest) {
  const admin = await requireAdmin();
  if (admin.res) return admin.res;
  const user = admin.auth.user;
  const ip = clientIp(req);

  if (limiter.isLimited(`dev-exec:${ip}`, MAX_PER_MINUTE)) {
    return NextResponse.json(
      { error: "Te veel commando's — wacht een minuut" },
      { status: 429, headers: { "Retry-After": "60" } }
    );
  }

  const body = await req.json().catch(() => null);
  const token = typeof body?.token === "string" ? body.token : "";
  const id = typeof body?.id === "string" ? body.id : "";
  const rawArgs: unknown = body?.args;
  const args = Array.isArray(rawArgs)
    ? rawArgs.filter((a): a is string => typeof a === "string").slice(0, 4)
    : [];

  if (!token) {
    return NextResponse.json(
      { error: "Ontgrendeling vereist — open de terminal en ontgrendel opnieuw" },
      { status: 401 }
    );
  }
  if (!id) {
    return NextResponse.json({ error: "Ontbrekend commando" }, { status: 400 });
  }

  // Unlock-token valideren tegen de bcrypt-hash van dezelfde gebruiker.
  const dbUser = await prisma.user.findUnique({ where: { id: user.id } });
  if (!dbUser || !readPendingToken(token, dbUser.passwordHash)) {
    return NextResponse.json(
      { error: "Ontgrendeling vereist — open de terminal en ontgrendel opnieuw" },
      { status: 401 }
    );
  }

  const cmd = findCommand(id);
  if (!cmd) {
    return NextResponse.json(
      { error: `Onbekend commando "${id}" — gebruik alleen de lijst met commando's` },
      { status: 400 }
    );
  }

  // Argumenten eerst valideren (universele uitleg), dán platform-check —
  // anders zie je op Windows alleen "alleen op Linux" en nooit wat er
  // mis is met je invoer.
  const built = cmd.build(args);
  if ("error" in built) {
    return NextResponse.json({ error: built.error }, { status: 400 });
  }
  if (cmd.linuxOnly && process.platform === "win32") {
    return NextResponse.json(
      { error: `"${id}" werkt alleen op de Linux-server (productie); lokaal is het niet beschikbaar` },
      { status: 400 }
    );
  }

  limiter.record(`dev-exec:${ip}`);
  logger.info("dev exec", { userId: user.id, ip, command: cmd.id, args });
  await logAudit(user.id, "dev.exec", "dev-command", cmd.id, { args, ip });

  return await new Promise<NextResponse>((resolve) => {
    execFile(
      built.file,
      built.args,
      { timeout: EXEC_TIMEOUT_MS, maxBuffer: 256 * 1024, windowsHide: true, encoding: "utf8" },
      (err, stdout, stderr) => {
        const out = (stdout ?? "").slice(0, MAX_OUTPUT);
        const errOut = (stderr ?? "").slice(0, MAX_OUTPUT);
        if (err && !out && !errOut) {
          const code = (err as NodeJS.ErrnoException).code;
          resolve(
            NextResponse.json({
              ok: false,
              output:
                code === "ENOENT"
                  ? `Commando "${built.file}" is niet beschikbaar op dit systeem.`
                  : `Uitvoering mislukt: ${err.message}`,
            })
          );
          return;
        }
        resolve(
          NextResponse.json({
            ok: !err || !!out,
            output: (out + (errOut ? (out ? "\n" : "") + errOut : "")).trim() || "(geen uitvoer)",
            exitCode: err ? (err as { code?: number }).code ?? 1 : 0,
          })
        );
      }
    );
  });
}
