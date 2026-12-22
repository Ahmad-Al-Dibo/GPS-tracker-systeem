// Teltonika uitgaande commando's (feature 4.11) — tests:
//  A. Keten: web-app → loopback → listener → Codec12-frame naar het apparaat
//  B. Apparaat-antwoord (0x06) koppelt aan het commando (acknowledged)
//  C. DOUT1-puls: aan + automatisch uit na de duur
//  D. Web-route: verified-check, niet-verbonden → 409, validatie, audit
import net from "node:net";
import { prisma } from "@/lib/db";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const LISTENER = "http://127.0.0.1:8787";
const TCP_PORT = 5027;
const TAG = `cmd-${Date.now()}`;
const IMEI_ONLINE = `99${Date.now().toString().slice(-13)}`; // 15 cijfers
const IMEI_OFFLINE = `98${Date.now().toString().slice(-13)}`;

function check(cond: boolean, msg: string) {
  if (cond) console.log(`OK: ${msg}`);
  else {
    console.error(`FAIL: ${msg}`);
    process.exitCode = 1;
  }
}

/** CRC-16/IBM — dezelfde als de listener (teltonika/crc16.mjs). */
function crc16(buf: Buffer): number {
  let crc = 0x0000;
  for (const byte of buf) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xa001 : crc >>> 1;
    }
  }
  return crc & 0xffff;
}

/** Codec12-response van het apparaat (type 0x06 = ok / 0x11 = niet uitgevoerd). */
function buildCodec12Response(type: number, ascii: string): Buffer {
  const cmd = Buffer.from(ascii, "ascii");
  const data = Buffer.alloc(6 + cmd.length);
  data.writeUInt8(0x0c, 0);
  data.writeUInt8(0x01, 1);
  data.writeUInt8(type, 2);
  data.writeUInt16BE(cmd.length, 3);
  cmd.copy(data, 5);
  data.writeUInt8(0x01, 5 + cmd.length);
  const frame = Buffer.alloc(8 + data.length + 2);
  frame.writeUInt32BE(0, 0);
  frame.writeUInt32BE(data.length, 4);
  data.copy(frame, 8);
  frame.writeUInt16BE(crc16(data), 8 + data.length);
  return frame;
}

/** Fake apparaat: verbindt, doet de IMEI-handshake en verzamelt inkomende frames. */
function connectFakeDevice(imei: string): Promise<{
  socket: net.Socket;
  handshake: Promise<void>;
  nextFrame: (timeoutMs?: number) => Promise<Buffer>;
  close: () => void;
}> {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: "127.0.0.1", port: TCP_PORT });
    let buffer = Buffer.alloc(0);
    const waiters: ((b: Buffer) => void)[] = [];
    // Frames die aankomen vóórdat er een wachter is (bijv. direct na de
    // handshake) bewaren we — anders vallen ze stil weg.
    const pending: Buffer[] = [];
    let handshakeDone: (() => void) | null = null;
    let ackSeen = false;

    socket.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      // IMEI-ack: één byte 0x01 na de handshake.
      if (!ackSeen && buffer.length >= 1 && buffer[0] === 0x01) {
        ackSeen = true;
        buffer = buffer.subarray(1);
        handshakeDone?.();
      }
      // Volledige Codec12-frames uitleveren aan wachtenden (of bewaren).
      while (buffer.length >= 8) {
        const dataSize = buffer.readUInt32BE(4);
        const frameLen = 8 + dataSize + 2;
        if (buffer.length < frameLen) break;
        const frame = buffer.subarray(0, frameLen);
        buffer = buffer.subarray(frameLen);
        const w = waiters.shift();
        if (w) w(frame);
        else pending.push(frame);
      }
    });
    socket.on("error", reject);

    const handshake = new Promise<void>((res, rej) => {
      handshakeDone = res;
      setTimeout(() => rej(new Error("handshake-timeout")), 5000);
    });

    // IMEI-handshake: [len BE16][imei-ascii]
    const imeiBuf = Buffer.from(imei, "ascii");
    const hs = Buffer.alloc(2 + imeiBuf.length);
    hs.writeUInt16BE(imeiBuf.length, 0);
    imeiBuf.copy(hs, 2);
    socket.write(hs);

    resolve({
      socket,
      handshake,
      nextFrame: (timeoutMs = 5000) => {
        const queued = pending.shift();
        if (queued) return Promise.resolve(queued);
        return new Promise<Buffer>((res, rej) => {
          waiters.push(res);
          setTimeout(() => rej(new Error("frame-timeout")), timeoutMs);
        });
      },
      close: () => socket.destroy(),
    });
  });
}

async function main() {
  // ── Fixtures: voertuig + twee apparaten ──
  const login = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identifier: "admin@gps.local", password: "Admin123!" }),
  });
  check(login.status === 200, "login");
  const cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const H = { Cookie: cookie, "Content-Type": "application/json" };

  const vehicleRes = await fetch(`${BASE}/api/vehicles`, {
    method: "POST",
    headers: H,
    body: JSON.stringify({ name: `${TAG}-voertuig` }),
  });
  const vehicle = await vehicleRes.json().catch(() => ({}));
  check(vehicleRes.status === 201 && !!vehicle.id, `voertuig aangemaakt (${vehicleRes.status})`);
  if (!vehicle.id) return;
  const V = vehicle.id as string;

  const devOnline = await prisma.gpsDevice.create({
    data: {
      imei: IMEI_ONLINE,
      deviceType: "HARDWARE",
      status: "active",
      protocol: "codec8e",
      vehicleId: V, // gekoppeld → verified
    },
  });
  const devOffline = await prisma.gpsDevice.create({
    data: {
      imei: IMEI_OFFLINE,
      deviceType: "HARDWARE",
      status: "pending",
      protocol: "codec8e",
      vehicleId: V,
    },
  });

  const postCommand = async (trackerId: string, payload: unknown) => {
    const r = await fetch(`${BASE}/api/trackers/${trackerId}/command`, {
      method: "POST",
      headers: H,
      body: JSON.stringify(payload),
    });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };

  let fake: Awaited<ReturnType<typeof connectFakeDevice>> | null = null;

  try {
    // ══ A. Fake apparaat verbinden ══
    fake = await connectFakeDevice(IMEI_ONLINE);
    await fake.handshake;
    check(true, `fake apparaat verbonden (IMEI ${IMEI_ONLINE})`);

    // ══ B. Listener-endpoint direct: commando → Codec12-frame ══
    const cmdRes = await fetch(`${LISTENER}/command`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ imei: IMEI_ONLINE, command: "get_status" }),
    });
    const cmdBody = await cmdRes.json().catch(() => ({}));
    if (cmdRes.status !== 200) console.log("DEBUG /command:", cmdRes.status, JSON.stringify(cmdBody));
    check(cmdRes.status === 200 && !!cmdBody.id, `POST /command →200 met id (${cmdRes.status})`);
    check(cmdBody.status === "sent", `status sent (nu: ${cmdBody.status})`);

    const frame = await fake.nextFrame();
    check(frame.readUInt32BE(0) === 0, "frame begint met preamble0");
    check(frame[8] === 0x0c, `codec-id 0x0C (nu: 0x${frame[8].toString(16)})`);
    check(frame[10] === 0x05, "type 0x05 (command)");
    const cmdSize = frame.readUInt16BE(11);
    const ascii = frame.subarray(13, 13 + cmdSize).toString("ascii");
    check(ascii === "getstatus", `ASCII-commando getstatus (nu: ${ascii})`);
    const dataLen = frame.readUInt32BE(4);
    const crcGot = frame.readUInt16BE(8 + dataLen);
    const payload = frame.subarray(8, 8 + dataLen);
    check(crc16(payload) === crcGot, "CRC-16 klopt");

    // ══ C. Apparaat antwoordt (0x06 ok) → acknowledged ══
    fake.socket.write(buildCodec12Response(0x06, "getstatus"));
    await new Promise((r) => setTimeout(r, 300));
    const statusRes = await fetch(`${LISTENER}/command?id=${cmdBody.id}`);
    const statusBody = await statusRes.json().catch(() => ({}));
    check(statusRes.status === 200, `GET /command?id= (${statusRes.status})`);
    check(
      statusBody.status === "acknowledged",
      `status acknowledged na antwoord (nu: ${statusBody.status})`
    );

    // ══ D. DOUT1-puls: aan + automatisch uit ══
    const pulseRes = await fetch(`${LISTENER}/command`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        imei: IMEI_ONLINE,
        command: "dout_pulse",
        params: { durationMs: 300 },
      }),
    });
    check(pulseRes.status === 200, `dout_pulse geaccepteerd (${pulseRes.status})`);
    const pulseOn = await fake.nextFrame();
    const onSize = pulseOn.readUInt32BE(4);
    const onAscii = pulseOn.subarray(13, 13 + pulseOn.readUInt16BE(11)).toString("ascii");
    void onSize;
    check(onAscii === "setdigout 1 1", `puls aan (nu: ${onAscii})`);
    const pulseOff = await fake.nextFrame(3000);
    const offAscii = pulseOff.subarray(13, 13 + pulseOff.readUInt16BE(11)).toString("ascii");
    check(offAscii === "setdigout 1 0", `puls automatisch uit (nu: ${offAscii})`);

    // ══ E. Onbekend commando / niet-verbonden ══
    const unknown = await fetch(`${LISTENER}/command`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ imei: IMEI_ONLINE, command: "bestaat_niet" }),
    });
    check(unknown.status === 400, `onbekend commando →400 (${unknown.status})`);
    const notConnected = await fetch(`${LISTENER}/command`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ imei: IMEI_OFFLINE, command: "get_status" }),
    });
    check(notConnected.status === 409, `niet-verbonden apparaat →409 (${notConnected.status})`);

    // ══ F. Web-route ══
    const viaWeb = await postCommand(devOnline.id, { command: "get_status" });
    check(
      viaWeb.status === 200 && viaWeb.body.ok === true,
      `web-route stuurt commando (${viaWeb.status})`
    );
    const webFrame = await fake.nextFrame();
    const webAscii = webFrame.subarray(13, 13 + webFrame.readUInt16BE(11)).toString("ascii");
    check(webAscii === "getstatus", "web-commando komt als Codec12-frame aan");

    const auditRow = await prisma.auditLog.findFirst({
      where: { action: "tracker.command" },
      orderBy: { createdAt: "desc" },
    });
    check(!!auditRow, "audit-log bevat tracker.command");

    const offlineWeb = await postCommand(devOffline.id, { command: "get_status" });
    check(
      offlineWeb.status === 409,
      `web-route niet-verbonden →409 (${offlineWeb.status})`
    );
    check(
      (offlineWeb.body as { error?: string }).error?.includes("actieve verbinding") === true,
      "duidelijke foutmelding over verbinding"
    );

    // Unverified apparaat (geen vehicleId) → 403
    const devUnverified = await prisma.gpsDevice.create({
      data: {
        imei: `97${Date.now().toString().slice(-13)}`,
        deviceType: "HARDWARE",
        status: "pending",
        protocol: "codec8e",
      },
    });
    const unverified = await postCommand(devUnverified.id, { command: "get_status" });
    check(unverified.status === 403, `unverified apparaat →403 (${unverified.status})`);

    const badCommand = await postCommand(devOnline.id, { command: "banana" });
    check(badCommand.status === 400, `ongeldig commando →400 (${badCommand.status})`);

    const noSession = await fetch(`${BASE}/api/trackers/${devOnline.id}/command`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ command: "get_status" }),
    });
    check(noSession.status === 401, `zonder sessie →401 (${noSession.status})`);

    console.log(
      process.exitCode
        ? "\nCOMMANDO-TEST: MISLUKT"
        : "\nCOMMANDO-TEST: ALLE CHECKS GESLAAGD"
    );
  } finally {
    fake?.close();
    await prisma.auditLog.deleteMany({ where: { action: "tracker.command" } });
    await prisma.gpsDevice.deleteMany({
      where: { id: { in: [devOnline.id, devOffline.id] } },
    }).catch(() => undefined);
    await prisma.gpsDevice.deleteMany({ where: { imei: { startsWith: "97" } } }).catch(() => undefined);
    await fetch(`${BASE}/api/vehicles/${V}?permanent=true`, {
      method: "DELETE",
      headers: H,
    }).catch(() => undefined);
    await prisma.ingestSource.delete({ where: { id: V } }).catch(() => undefined);
  }
}

main().catch((err) => {
  console.error("FAIL: onverwachte fout", err);
  process.exitCode = 1;
});
