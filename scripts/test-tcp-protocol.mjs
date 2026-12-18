// Protocolregressietest voor teltonika/server.mjs (FMC920 AVL over TCP).
//
// Draait een EIGEN instantie van de TCP-service op vrije poorten, met een
// lokale stub-HTTP-ingest (GEEN echte database, GEEN echte server) zodat het
// ACK-beleid gecontroleerd kan worden.
//
// Gedekte gevallen (opdracht 10B):
//   1  geldige IMEI-handshake
//   2  ongeldige IMEI-handshake (niet-cijfers / foute lengte)
//   3  geldig Codec 8-frame
//   4  geldig Codec 8 Extended-frame
//   5  ongeldige CRC -> ACK 0, NIET doorgestuurd
//   6  onvolledig frame -> wachten, na aanvulling ACK
//   7  meerdere frames in EEN TCP-chunk -> volgorde + aantal ACK's
//   8  TCP-fragmentatie (bytes stuk voor stuk)
//   9  herverzending van hetzelfde frame
//  10  gelijktijdige verbindingen met verschillende IMEI's
//  11  ingest/DB tijdelijk onbeschikbaar (500) -> ACK 0
//  12  ingest weigert (403, ingetrokken apparaat) -> ACK 0 + verbinding dicht
//  13  ingest accepteert deels -> ACK = geaccepteerd aantal
//  14  onbekende codec -> stream reset
//  15  status-server /health bereikbaar vanaf loopback
//  16  record met timestamp buiten Date-bereik → frame toch ge-ACK'd (P0-fix)
//  17  corrupt record in een batch → goede records behouden, ACK = volledig
//  18  afwijkende trailer-count + strooibyte → frame toch verwerkt
//
//   node scripts/test-tcp-protocol.mjs
import net from 'node:net'
import http from 'node:http'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { crc16 } from '../teltonika/crc16.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

let failures = 0
const results = []
function check(name, ok, detail = '') {
  results.push(`${ok ? 'PASS' : 'FAIL'}: ${name}${detail ? ' - ' + detail : ''}`)
  if (!ok) failures++
}

// ── CRC + framebouw (gedeelde implementatie, zie teltonika/crc16.mjs) ───────
// Bekende-vector-guard (audit D1): CRC-16/ARC check value voor "123456789".
check(
  'crc16 bekende vector "123456789" = 0xBB3D',
  crc16(Buffer.from('123456789')) === 0xbb3d,
  `kreeg 0x${crc16(Buffer.from('123456789')).toString(16)}`
)

function buildFrame(payload) {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(0, 0)
  head.writeUInt32BE(payload.length, 4)
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc16(payload), 0)
  return Buffer.concat([head, payload, crc])
}

function gpsRecord(ts, lat, lon, speed = 0) {
  const buf = Buffer.alloc(24)
  buf.writeBigUInt64BE(BigInt(ts), 0)
  buf[8] = 0 // priority
  buf.writeInt32BE(Math.round(lon * 1e7), 9)
  buf.writeInt32BE(Math.round(lat * 1e7), 13)
  buf.writeInt16BE(60, 17) // altitude
  buf.writeUInt16BE(90, 19) // angle
  buf[21] = 9 // satellites
  buf.writeUInt16BE(speed, 22) // speed (2 bytes)
  return buf
}

/** Codec 8 payload met `n` records. */
function codec8Payload(ts, lat, lon, n = 1) {
  const parts = []
  for (let i = 0; i < n; i++) {
    parts.push(gpsRecord(ts + i * 1000, lat, lon))
    parts.push(Buffer.from([0x00])) // event id (1B)
    parts.push(Buffer.from([0x01])) // total IO (1B) = 1
    parts.push(Buffer.from([0x01, 0x15, 0x01])) // N1=1: id 21 = 1
    parts.push(Buffer.from([0x00])) // N2
    parts.push(Buffer.from([0x00])) // N4
    parts.push(Buffer.from([0x00])) // N8
  }
  return Buffer.concat([Buffer.from([0x08, n]), ...parts, Buffer.from([n])])
}

/** Codec 8 Extended payload met `n` records. */
function codec8ePayload(ts, lat, lon, n = 1) {
  const parts = []
  for (let i = 0; i < n; i++) {
    parts.push(gpsRecord(ts + i * 1000, lat, lon))
    parts.push(Buffer.from([0x00, 0x00])) // event id (2B)
    parts.push(Buffer.from([0x00, 0x01])) // total IO (2B) = 1
    parts.push(Buffer.from([0x00, 0x01])) // N1 (2B) = 1
    parts.push(Buffer.from([0x00, 0x15, 0x01])) // id 21 = 1
    parts.push(Buffer.from([0x00, 0x00])) // N2
    parts.push(Buffer.from([0x00, 0x00])) // N4
    parts.push(Buffer.from([0x00, 0x00])) // N8
    parts.push(Buffer.from([0x00, 0x00])) // NX
  }
  return Buffer.concat([Buffer.from([0x8e, n]), ...parts, Buffer.from([n])])
}

function handshake(imei) {
  const body = Buffer.from(imei, 'ascii')
  const buf = Buffer.alloc(2 + body.length)
  buf.writeUInt16BE(body.length, 0)
  body.copy(buf, 2)
  return buf
}

// ── Mini-TCP-client met buffer + waitFor ────────────────────────────────────
function connect(port) {
  const state = { sock: null, buf: Buffer.alloc(0), closed: false, waiters: [] }
  const kick = () => {
    state.waiters = state.waiters.filter((w) => {
      if (w.pred(state.buf, state)) {
        clearTimeout(w.timer)
        w.resolve(w.pred(state.buf, state))
        return false
      }
      return true
    })
  }
  const sock = net.createConnection({ host: '127.0.0.1', port })
  sock.on('data', (c) => {
    state.buf = Buffer.concat([state.buf, c])
    kick()
  })
  sock.on('close', () => {
    state.closed = true
    kick()
  })
  sock.on('error', () => {})
  state.sock = sock
  state.write = (b) => {
    if (!state.closed && !sock.destroyed) sock.write(b)
  }
  state.waitFor = (pred, ms = 4000) =>
    new Promise((resolve, reject) => {
      if (pred(state.buf, state)) return resolve(true)
      const timer = setTimeout(() => {
        state.waiters = state.waiters.filter((w) => w.timer !== timer)
        reject(new Error(`timeout waiting (buffered=${state.buf.length})`))
      }, ms)
      state.waiters.push({ pred, resolve, timer })
      kick()
    })
  state.close = () => sock.destroy()
  return state
}

// De handshake geeft 1 byte terug; daarna volgen ACK's van 4 bytes.
const ackOffset = 1
const waitAck = (st, index, ms) =>
  st.waitFor((b) => b.length >= ackOffset + (index + 1) * 4, ms).then(() => st.buf.readUInt32BE(ackOffset + index * 4))

// ── Stub-ingest: gedrag via het IMEI ───────────────────────────────────────
//  9999... -> 500 (DB onbereikbaar)
//  8888... -> 403 (ingetrokken)
//  7777... -> deels geaccepteerd (halveer)
//  anders  -> alles accepteren
const received = []
let stubServer
let stubPort

function startStub() {
  return new Promise((resolve) => {
    stubServer = http.createServer((req, res) => {
      let raw = ''
      req.on('data', (c) => (raw += c))
      req.on('end', () => {
        let body = null
        try {
          body = JSON.parse(raw)
        } catch {}
        if (body) received.push(body)
        res.setHeader('Content-Type', 'application/json')
        if (body?.imei?.startsWith('9999')) {
          res.statusCode = 500
          res.end(JSON.stringify({ accepted: 0, error: 'db onbereikbaar' }))
        } else if (body?.imei?.startsWith('8888')) {
          res.statusCode = 403
          res.end(JSON.stringify({ accepted: 0, error: 'device ingetrokken' }))
        } else if (body?.imei?.startsWith('7777')) {
          res.end(JSON.stringify({ accepted: Math.floor((body.records?.length ?? 0) / 2) }))
        } else {
          res.end(JSON.stringify({ accepted: body?.records?.length ?? 0 }))
        }
      })
    })
    stubServer.listen(0, '127.0.0.1', () => {
      stubPort = stubServer.address().port
      resolve()
    })
  })
}

// ── Server-proces ───────────────────────────────────────────────────────────
let child
const TCP_PORT = 15000 + Math.floor(Math.random() * 5000)
const HTTP_PORT = TCP_PORT + 1

function startServer() {
  child = spawn(process.execPath, [join(ROOT, 'teltonika', 'server.mjs')], {
    env: {
      ...process.env,
      GPS_TCP_PORT: String(TCP_PORT),
      GPS_TCP_HOST: '127.0.0.1',
      GPS_HTTP_PORT: String(HTTP_PORT),
      GPS_HTTP_HOST: '127.0.0.1',
      WEB_INGEST_URL: `http://127.0.0.1:${stubPort}/api/ingest/teltonika`,
      TELTONIKA_INGEST_KEY: 'test-key',
      GPS_TCP_HANDSHAKE_TIMEOUT: '5',
      GPS_TCP_PARTIAL_FRAME_TIMEOUT: '5',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const logs = []
  child.stdout.on('data', (d) => logs.push(d.toString()))
  child.stderr.on('data', (d) => logs.push(d.toString()))
  child.getLogs = () => logs.join('')
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('server start timeout')), 8000)
    const iv = setInterval(() => {
      if (child.getLogs().includes('AVL server listening')) {
        clearInterval(iv)
        clearTimeout(t)
        resolve()
      }
    }, 100)
    child.on('exit', (code) => {
      clearInterval(iv)
      clearTimeout(t)
      reject(new Error(`server exited early (${code}): ${child.getLogs()}`))
    })
  })
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function main() {
  await startStub()
  await startServer()
  received.length = 0

  const TS = new Date('2026-11-19T10:00:00Z').getTime()

  // ── 1) geldige IMEI-handshake ──
  {
    const st = connect(TCP_PORT)
    st.write(handshake('868618088364708'))
    await st.waitFor((b) => b.length >= 1)
    check('geldige IMEI-handshake -> 0x01', st.buf[0] === 0x01, `got 0x${st.buf[0].toString(16)}`)
    st.close()
  }

  // ── 2) ongeldige IMEI-handshake ──
  for (const [label, imei] of [
    ['niet-cijfers', 'ABCDEFGHIJKLMNO'],
    ['te kort', '123'],
  ]) {
    const st = connect(TCP_PORT)
    st.write(handshake(imei))
    await st.waitFor((b) => b.length >= 1)
    await st.waitFor((b, s) => s.closed, 3000).catch(() => {})
    check(`ongeldige IMEI (${label}) -> 0x00 + dicht`, st.buf[0] === 0x00 && st.closed, `byte=${st.buf[0]} closed=${st.closed}`)
    st.close()
  }

  // ── 3) geldig Codec 8-frame ──
  {
    const st = connect(TCP_PORT)
    st.write(handshake('868618088364708'))
    await st.waitFor((b) => b.length >= 1)
    st.write(buildFrame(codec8Payload(TS, 52.37, 4.89, 3)))
    const ack = await waitAck(st, 0)
    check('Codec 8-frame met 3 records -> ACK 3', ack === 3, `ack=${ack}`)
    st.close()
  }

  // ── 4) geldig Codec 8 Extended-frame ──
  {
    const st = connect(TCP_PORT)
    st.write(handshake('868618088364708'))
    await st.waitFor((b) => b.length >= 1)
    st.write(buildFrame(codec8ePayload(TS, 51.92, 4.48, 2)))
    const ack = await waitAck(st, 0)
    check('Codec 8 Extended met 2 records -> ACK 2', ack === 2, `ack=${ack}`)
    st.close()
  }

  // ── 5) ongeldige CRC -> ACK 0 en NIET doorgestuurd ──
  {
    const before = received.length
    const st = connect(TCP_PORT)
    st.write(handshake('868618088364708'))
    await st.waitFor((b) => b.length >= 1)
    const frame = buildFrame(codec8Payload(TS, 52.37, 4.89, 1))
    frame[frame.length - 1] ^= 0xff // CRC corrumperen
    st.write(frame)
    const ack = await waitAck(st, 0)
    await sleep(150)
    check('ongeldige CRC -> ACK 0', ack === 0, `ack=${ack}`)
    check('ongeldige CRC -> niet naar ingest', received.length === before, `before=${before} after=${received.length}`)
    // 3x achter elkaar -> verbinding wordt afgesloten (geen oneindige retry-storm)
    st.write(frame)
    st.write(frame)
    await sleep(400)
    check('3x ongeldige CRC -> verbinding afgesloten', st.closed, `closed=${st.closed}`)
    st.close()
  }

  // ── 6) onvolledig frame -> pas ACK na aanvulling ──
  {
    const st = connect(TCP_PORT)
    st.write(handshake('868618088364708'))
    await st.waitFor((b) => b.length >= 1)
    const frame = buildFrame(codec8Payload(TS, 52.37, 4.89, 2))
    st.write(frame.subarray(0, 12)) // deel 1
    await sleep(250)
    const gotEarly = st.buf.length >= ackOffset + 4
    st.write(frame.subarray(12)) // deel 2 (rest)
    const ack = await waitAck(st, 0)
    check('onvolledig frame -> geen ACK vóór volledig frame', !gotEarly, `earlyAck=${gotEarly}`)
    check('onvolledig frame -> ACK na aanvulling', ack === 2, `ack=${ack}`)
    st.close()
  }

  // ── 7) meerdere frames in EEN TCP-chunk ──
  {
    const before = received.length
    const st = connect(TCP_PORT)
    st.write(handshake('868618088364708'))
    await st.waitFor((b) => b.length >= 1)
    const f1 = buildFrame(codec8Payload(TS, 52.37, 4.89, 1))
    const f2 = buildFrame(codec8ePayload(TS, 52.38, 4.90, 4))
    const f3 = buildFrame(codec8Payload(TS, 52.39, 4.91, 2))
    st.write(Buffer.concat([f1, f2, f3])) // alles in één write
    const a0 = await waitAck(st, 0)
    const a1 = await waitAck(st, 1)
    const a2 = await waitAck(st, 2)
    await sleep(150)
    check('meerdere frames in één chunk -> 3 ACK\'s in volgorde', a0 === 1 && a1 === 4 && a2 === 2, `${a0},${a1},${a2}`)
    check('meerdere frames in één chunk -> 3 payloads naar ingest', received.length === before + 3, `delta=${received.length - before}`)
    st.close()
  }

  // ── 8) TCP-fragmentatie: byte voor byte ──
  {
    const st = connect(TCP_PORT)
    st.write(handshake('868618088364708'))
    await st.waitFor((b) => b.length >= 1)
    const frame = buildFrame(codec8ePayload(TS, 52.40, 4.92, 5))
    for (let i = 0; i < frame.length; i++) {
      st.write(frame.subarray(i, i + 1))
      if (i % 17 === 0) await sleep(1)
    }
    const ack = await waitAck(st, 0)
    check('fragmentatie byte-voor-byte -> ACK 5', ack === 5, `ack=${ack}`)
    st.close()
  }

  // ── 9) herverzending van hetzelfde frame ──
  {
    const st = connect(TCP_PORT)
    st.write(handshake('868618088364708'))
    await st.waitFor((b) => b.length >= 1)
    const frame = buildFrame(codec8Payload(TS, 52.41, 4.93, 2))
    st.write(frame)
    const a0 = await waitAck(st, 0)
    st.write(frame)
    const a1 = await waitAck(st, 1)
    check('herverzending -> ACK 2 en ACK 2 (server blijft ACK\'en)', a0 === 2 && a1 === 2, `${a0},${a1}`)
    st.close()
  }

  // ── 10) gelijktijdige verbindingen met verschillende IMEI's ──
  {
    const a = connect(TCP_PORT)
    const b = connect(TCP_PORT)
    a.write(handshake('868618088364701'))
    b.write(handshake('868618088364702'))
    await a.waitFor((x) => x.length >= 1)
    await b.waitFor((x) => x.length >= 1)
    check('twee gelijktijdige handshakes geaccepteerd', a.buf[0] === 0x01 && b.buf[0] === 0x01, `${a.buf[0]},${b.buf[0]}`)
    // ruis: A stuurt 3 frames, B stuurt ondertussen ook
    const fa = Buffer.concat([1, 2, 3].map((i) => buildFrame(codec8Payload(TS + i * 1000, 52.5, 4.5, 1))))
    const fb = Buffer.concat([1, 2].map((i) => buildFrame(codec8ePayload(TS + i * 1000, 53.5, 5.5, 2))))
    a.write(fa)
    b.write(fb)
    const aa0 = await waitAck(a, 0)
    const aa1 = await waitAck(a, 1)
    const aa2 = await waitAck(a, 2)
    const bb0 = await waitAck(b, 0)
    const bb1 = await waitAck(b, 1)
    check('gelijktijdige IMEI\'s -> onafhankelijke ACK\'s', aa0 === 1 && aa1 === 1 && aa2 === 1 && bb0 === 2 && bb1 === 2,
      `A=${aa0},${aa1},${aa2} B=${bb0},${bb1}`)
    a.close()
    b.close()
  }

  // ── 11) ingest/DB onbereikbaar (500) -> ACK 0 ──
  {
    const st = connect(TCP_PORT)
    st.write(handshake('999900000000001'))
    await st.waitFor((b) => b.length >= 1)
    st.write(buildFrame(codec8Payload(TS, 52.37, 4.89, 2)))
    const ack = await waitAck(st, 0)
    check('ingest 500 (DB onbereikbaar) -> ACK 0', ack === 0, `ack=${ack}`)
    st.close()
  }

  // ── 12) ingest weigert (403) -> ACK 0 + dicht ──
  {
    const st = connect(TCP_PORT)
    st.write(handshake('888800000000001'))
    await st.waitFor((b) => b.length >= 1)
    st.write(buildFrame(codec8Payload(TS, 52.37, 4.89, 2)))
    await st.waitFor((b, s) => s.closed || b.length >= ackOffset + 4, 5000)
    await sleep(200)
    const ack = st.buf.length >= ackOffset + 4 ? st.buf.readUInt32BE(ackOffset) : -1
    check('ingest 403 (ingetrokken) -> ACK 0', ack === 0, `ack=${ack}`)
    check('ingest 403 -> verbinding afgesloten', st.closed, `closed=${st.closed}`)
    st.close()
  }

  // ── 13) ingest accepteert deels -> ACK = geaccepteerd ──
  {
    const st = connect(TCP_PORT)
    st.write(handshake('777700000000001'))
    await st.waitFor((b) => b.length >= 1)
    st.write(buildFrame(codec8Payload(TS, 52.37, 4.89, 5)))
    const ack = await waitAck(st, 0)
    check('deels geaccepteerd (5 -> 2) -> ACK 2', ack === 2, `ack=${ack}`)
    st.close()
  }

  // ── 14) onbekende codec -> stream reset ──
  {
    const st = connect(TCP_PORT)
    st.write(handshake('868618088364708'))
    await st.waitFor((b) => b.length >= 1)
    const payload = Buffer.from([0x16, 0x01, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00]) // codec 16 (niet ondersteund)
    const frame = Buffer.concat([
      Buffer.from([0, 0, 0, 0]),
      (() => { const l = Buffer.alloc(4); l.writeUInt32BE(payload.length, 0); return l })(),
      payload,
      (() => { const c = Buffer.alloc(4); c.writeUInt32BE(crc16(payload), 0); return c })(),
    ])
    st.write(frame)
    await st.waitFor((b, s) => s.closed, 4000).catch(() => {})
    check('onbekende codec -> verbinding gereset', st.closed, `closed=${st.closed}`)
    st.close()
  }

  // ── 15) status-server /health (loopback) ──
  {
    const res = await fetch(`http://127.0.0.1:${HTTP_PORT}/health`).catch(() => null)
    const body = res ? await res.json().catch(() => null) : null
    check('status-server /health bereikbaar', !!body && body.status === 'ok', JSON.stringify(body ?? null))
    check('status-server meldt open connections (geen leak van records buiten loopback)',
      body && typeof body.openConnections === 'number')
  }

  // ── 16) timestamp buiten Date-bereik → frame niet verworpen (P0-regressie) ──
  {
    const st = connect(TCP_PORT)
    st.write(handshake('868618088364708'))
    await st.waitFor((b) => b.length >= 1)
    const before = received.length
    // 1e16 ms valt buiten ±8.64e15 (Date-bereik). Oud: RangeError in
    // parseRecord → heel frame verworpen → ACK 0 → permanente resend-loop.
    st.write(buildFrame(codec8Payload(1e16, 52.37, 4.89, 1)))
    const ack = await waitAck(st, 0)
    check("timestamp buiten Date-bereik -> frame toch ge-ACK'd (geen ACK 0)", ack === 1, `ack=${ack}`)
    check("timestamp buiten Date-bereik -> record toch doorgestuurd", received.length === before + 1,
      `delta=${received.length - before}`)
    st.close()
  }

  // ── 17) corrupt record → goede records behouden, ACK = volledig ──
  {
    const st = connect(TCP_PORT)
    st.write(handshake('868618088364708'))
    await st.waitFor((b) => b.length >= 1)
    // count=2 maar record 2 is 3 bytes (te kort voor een record-header).
    // Oud: hele frame verworpen (ACK 0). Nu: record 1 behouden, record 2
    // telt als dropped en wordt meegeteld voor de ACK zodat het device stopt.
    const good = Buffer.concat([
      gpsRecord(TS, 52.37, 4.89),
      Buffer.from([0x00, 0x01, 0x01, 0x15, 0x01, 0x00, 0x00, 0x00]),
    ])
    const payload = Buffer.concat([
      Buffer.from([0x08, 0x02]),
      good,
      Buffer.from([0xaa, 0xbb, 0xcc]),
      Buffer.from([0x02]),
    ])
    st.write(buildFrame(payload))
    const ack = await waitAck(st, 0)
    const lastBody = received[received.length - 1]
    check("corrupt record -> ACK = volledige frame-telling (dropped meegeteld)", ack === 2, `ack=${ack}`)
    check("corrupt record -> goede record behouden (1 doorgestuurd)", lastBody?.records?.length === 1,
      `records=${lastBody?.records?.length}`)
    st.close()
  }

  // ── 18) afwijkende trailer-count + strooibyte → toch verwerkt ──
  {
    const st = connect(TCP_PORT)
    st.write(handshake('868618088364708'))
    await st.waitFor((b) => b.length >= 1)
    // Tweepersoons-frame met een strooibyte vóór de trailer én een trailer die
    // niet matcht met de count. Oud: frame verworpen (ACK 0). Nu: warning +
    // verwerkt.
    const base = codec8Payload(TS, 52.37, 4.89, 2)
    const payload = Buffer.concat([base.subarray(0, base.length - 1), Buffer.from([0xee, 0x07])])
    st.write(buildFrame(payload))
    const ack = await waitAck(st, 0)
    const lastBody = received[received.length - 1]
    check("trailer-mismatch + strooibyte -> frame toch ge-ACK'd", ack === 2, `ack=${ack}`)
    check("trailer-mismatch + strooibyte -> 2 records doorgestuurd", lastBody?.records?.length === 2,
      `records=${lastBody?.records?.length}`)
    st.close()
  }

  // ── samenvatting ──
  for (const r of results) console.log(r)
  console.log(`\n${results.length - failures}/${results.length} geslaagd`)
  return failures === 0
}

main()
  .then(async (ok) => {
    await shutdownAll()
    process.exit(ok ? 0 : 1)
  })
  .catch(async (err) => {
    console.error('TEST CRASH:', err.message)
    if (child?.getLogs) console.error(child.getLogs().split('\n').slice(-40).join('\n'))
    for (const r of results) console.log(r)
    await shutdownAll()
    process.exit(1)
  })

async function shutdownAll() {
  try {
    child?.kill('SIGTERM')
  } catch {}
  try {
    stubServer?.close()
  } catch {}
  await sleep(300)
}
