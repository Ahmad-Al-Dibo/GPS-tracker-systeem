import net from 'node:net'
import http from 'node:http'
import tls from 'node:tls'
import fsMod from 'node:fs'

/**
 * Teltonika FMC920 — AVL-ontvangstserver (afzonderlijk proces, onafhankelijk
 * van Next.js) + interne statuspagina.
 *
 * TCP (GPS_TCP_PORT, default 127.0.0.1:5027 — publiek via nginx stream :5556):
 *   1) IMEI-handshake: 2 bytes lengte + IMEI-ASCII -> server antwoordt 0x01
 *   2) frame: preamble(4x00) | length(4) | [optioneel 4B leading CRC] | payload | crc(4)
 *      CRC = CRC-16/IBM (poly 0x8005, reflected 0xA001, init 0) over het
 *      payload; 4-byte CRC-veld = 0x0000 || crc16 (of crc16 gedupliceerd).
 *      Geverifieerd tegen echte FMC920-frames (HARDWARE/, scripts/crc-investigation.mjs).
 *   3) payload: codecId(1) | recordCount(1) | records... | recordCount(1)
 *      - Codec 8   (0x08): GPS-element 24B, Event IoID 1B, IO-counts 1B
 *      - Codec 8E  (0x8E): GPS-element 24B, Event IoID 2B, IO-counts 2B + NX-groep
 *      Record-layout FMC920 (FW 04.00.00), bewezen met echte frames:
 *        timestamp(8) | priority(1) | lon(4) | lat(4) | altitude(2) | angle(2)
 *        | satellites(1) | speed(2)   -> 24 bytes, GEEN aparte "generation type"
 *   4) ACK = 4 bytes aantal DUURZAAM geaccepteerde records (ACK Type = AVL)
 *
 * HTTP (GPS_HTTP_PORT, default 127.0.0.1:8787): alleen interne health/status.
 *   Beperkt tot loopback: bevat IMEI's en laatste posities -> nooit publiek.
 *
 * Beveiligingsgrens van het Teltonika-protocol zelf:
 *   - De IMEI-handshake identificeert, maar authenticéert NIET (IMEI is geen
 *     geheim). Een willekeurige client kan een IMEI claimen.
 *   - Zonder TLS is elk tussenstation in staat data te lezen/wijzigen.
 *   - Daarom: TLS (GPS_TLS_CERT/KEY) of een privé-netwerk/VPN, rate-limiting op
 *     auto-registratie in de web-app, en een interne ingest-key tussen deze
 *     service en Next.js.
 */

const TCP_PORT = Number(process.env.GPS_TCP_PORT ?? process.env.GPS_INTERNAL_PORT ?? process.env.AVL_PORT ?? 5027)
// Default LOOPOBACK: de publieke poort (5556) komt van nginx stream. Zet
// expliciet 0.0.0.0 alleen als er GEEN nginx-proxy is en de firewall dit toelaat.
const TCP_HOST = process.env.GPS_TCP_HOST ?? '127.0.0.1'
const HTTP_PORT = Number(process.env.GPS_HTTP_PORT ?? process.env.HTTP_PORT ?? 8787)
const HTTP_HOST = process.env.GPS_HTTP_HOST ?? '127.0.0.1'
// Timeout-beleid (fases gescheiden — NIET een korte generieke idle-timeout die
// legitieme apparaten doodt die zelden sturen op een open verbinding):
//   handshake : verbinding moet binnen Xs de IMEI-handshake afronden
//   partial   : onvolledig frame + stilte = corrupte stroom -> reset
//   idle      : optioneel (0 = uit); alleen inschakelen met beleid per vloot
//   keepalive : TCP-probes detecteren dode peers zonder actieve sockets te killen
const HANDSHAKE_TIMEOUT_S = Number(process.env.GPS_TCP_HANDSHAKE_TIMEOUT ?? 30)
const PARTIAL_FRAME_TIMEOUT_S = Number(process.env.GPS_TCP_PARTIAL_FRAME_TIMEOUT ?? 60)
const IDLE_TIMEOUT_S = Number(process.env.GPS_TCP_IDLE_TIMEOUT ?? 0) // 0 = uitgeschakeld
const KEEPALIVE_MS = Number(process.env.GPS_TCP_KEEPALIVE_MS ?? 60_000)
const LOG_RAW = process.env.GPS_LOG_RAW === '1'
const TLS_CERT = process.env.GPS_TLS_CERT
const TLS_KEY = process.env.GPS_TLS_KEY

// Frame-bewaking: boven deze grens is de stream uit synchronisatie (geen
// legitiem FMC920-frame). En na N opeenvolgende ongeldige frames -> verbinding
// sluiten zodat het apparaat herverbindt en de log opvalt.
const MAX_PAYLOAD_BYTES = 262_144
const MAX_CONSECUTIVE_BAD_FRAMES = 3
const MAX_CONCURRENT_CONNECTIONS = Number(process.env.GPS_TCP_MAX_CONN ?? 512)

const devices = new Map()
const recent = []
const MAX_RECENT = 200

// --- Structured JSON logging (nooit geheimen, volledige payloads of IMEI-hashes loggen) ---
function log(level, msg, fields = {}) {
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    service: 'gps-tcp',
    msg,
    ...fields,
  })
  if (level === 'error' || level === 'warn') process.stderr.write(line + '\n')
  else process.stdout.write(line + '\n')
}

// --- Actieve verbindingen per IMEI -------------------------------------------
// connectionState (hier) = TCP-connectiviteit; NIET de GPS-versheid (die leeft
// in de web-app). Registry ondersteunt lifecycle-observatie en duplicaat-schop.
const connections = new Map() // imei -> { socket, remote, connectedAt, lastActivityAt }

function registerConnection(imei, socket, remote) {
  const prev = connections.get(imei)
  if (prev && prev.socket !== socket) {
    log('warn', 'duplicate connection replaced', { imei, oldRemote: prev.remote, remote })
    prev.socket.destroy() // nieuwste verbinding wint (device is herverbonden)
  }
  connections.set(imei, {
    socket,
    remote,
    connectedAt: new Date().toISOString(),
    lastActivityAt: new Date().toISOString(),
  })
}

function unregisterConnection(imei, socket) {
  const cur = connections.get(imei)
  // Vergelijk op socket-identiteit (niet op remote-string): achter nginx stream
  // hebben alle peers hetzelfde adres, poorten zijn uniek maar sockets zijn
  // betrouwbaarder.
  if (cur && cur.socket === socket) connections.delete(imei)
}

// CRC-16/IBM — gedeelde implementatie (audit D1), zie ./crc16.mjs
import { crc16 } from './crc16.mjs'

/**
 * Parse de IO-sectie vanaf `pos` voor codec 8 (1-byte IDs, 1-byte counts)
 * of codec 8E (2-byte IDs, 2-byte counts + NX-groep). Retourneert { ios, next }.
 * Gooit bij elke overschrijding van `limit` — een ongeldige IO-sectie mag niet
 * stilletjes als betrouwbare data doorgaan.
 */
function parseIoSection(buf, pos, codec8e, limit) {
  const idSize = codec8e ? 2 : 1
  const countSize = codec8e ? 2 : 1
  const readId = (o) => (codec8e ? buf.readUInt16BE(o) : buf[o])
  const readCount = (o) => {
    if (o + countSize > limit) throw new RangeError('io count out of bounds')
    return codec8e ? buf.readUInt16BE(o) : buf[o]
  }
  const ios = []
  for (const vs of [1, 2, 4, 8]) {
    const n = readCount(pos)
    if (n > 255) throw new RangeError('io count implausible')
    pos += countSize
    for (let i = 0; i < n; i++) {
      if (pos + idSize + vs > limit) throw new RangeError('io element out of bounds')
      const id = readId(pos)
      let value
      if (vs === 1) value = buf[pos + idSize]
      else if (vs === 2) value = buf.readUInt16BE(pos + idSize)
      else if (vs === 4) value = buf.readUInt32BE(pos + idSize)
      else value = buf.readBigUInt64BE(pos + idSize).toString()
      ios.push({ id, value, size: vs })
      pos += idSize + vs
    }
  }
  if (codec8e) {
    const nx = readCount(pos)
    if (nx > 255) throw new RangeError('nx count implausible')
    pos += countSize
    for (let i = 0; i < nx; i++) {
      if (pos + idSize + 2 > limit) throw new RangeError('nx header out of bounds')
      const id = readId(pos)
      const len = buf.readUInt16BE(pos + idSize)
      pos += idSize + 2
      if (pos + len > limit) throw new RangeError('nx value out of bounds')
      ios.push({ id, value: buf.subarray(pos, pos + len).toString('hex'), size: len })
      pos += len
    }
  }
  return { ios, next: pos }
}

/**
 * Parse een record vanaf `offset`. GPS-kop = 24 B (zie bestandskop); de
 * recordgrens wordt dynamisch bepaald door de IO-sectie.
 */
function parseRecord(buf, offset, codec, limit) {
  const codec8e = codec === 0x8e
  if (offset + 24 + (codec8e ? 4 : 2) > limit) throw new RangeError('record header out of bounds')
  const ts = Number(buf.readBigUInt64BE(offset))
  const priority = buf[offset + 8]
  const lon = buf.readInt32BE(offset + 9) / 1e7
  const lat = buf.readInt32BE(offset + 13) / 1e7
  const altitude = buf.readInt16BE(offset + 17)
  const angle = buf.readUInt16BE(offset + 19)
  const satellites = buf[offset + 21]
  const speed = buf.readUInt16BE(offset + 22)
  const eventIoId = codec8e ? buf.readUInt16BE(offset + 24) : buf[offset + 24]
  const ioStart = offset + (codec8e ? 28 : 26)
  const parsed = parseIoSection(buf, ioStart, codec8e, limit)
  return {
    next: parsed.next,
    record: {
      timestamp: safeTimestamp(ts),
      priority,
      lat,
      lon,
      altitude,
      angle,
      satellites,
      speed,
      eventIoId,
      io: parsed.ios,
    },
  }
}

/**
 * Veilige timestamp-conversie. `new Date(ts).toISOString()` gooit een
 * RangeError buiten ±8.64e15 ms (een readBigUInt64BE kan 1.8e19 opleveren) —
 * dat verwees vroeger het HELE frame met ACK-0, wat het device in een
 * permanente resend-loop bracht. Buiten bereik of 0 → null; de web-app valt
 * terug op ontvangsttijd.
 */
const MAX_DATE_MS = 8.64e15
function safeTimestamp(ts) {
  if (!Number.isFinite(ts) || ts === 0 || Math.abs(ts) > MAX_DATE_MS) return null
  return new Date(ts).toISOString()
}

/**
 * Parse een volledige payload (codec + count + records + trailer-count).
 * Retourneert { ok, codec, records, dropped, reason }: alleen `ok:true` mag
 * doorgestuurd en ge-ACK'd worden. Alleen structurele corruptie (onbekende
 * codec, lege payload) verwerpt het frame; problemen in een enkel record of
 * een afwijkende trailer tellen als `dropped` zodat de overige records
 * behouden blijven en het frame ge-ACK'd wordt — een ACK-0 voor het hele
 * frame stuurt het device in een permanente resend-loop.
 */
function parsePayload(payload) {
  if (payload.length < 4) return { ok: false, reason: 'payload te kort', records: [], dropped: 0 }
  const codec = payload[0]
  if (codec !== 0x08 && codec !== 0x8e) {
    return { ok: false, reason: `onbekende codec 0x${codec.toString(16)}`, records: [], dropped: 0 }
  }
  const count = payload[1]
  if (count < 1) return { ok: false, reason: 'recordCount 0', records: [], dropped: 0 }
  if (payload[payload.length - 1] !== count) {
    // Trailer wijkt af (stroeibyte of firmware-variant): waarschuwen maar het
    // frame niet weggooien — de daadwerkelijk geparseerde records zijn leidend.
    log('warn', 'trailer-count wijkt af', { trailer: payload[payload.length - 1], count })
  }
  const limit = payload.length - 1
  const records = []
  let offset = 2
  for (let i = 0; i < count; i++) {
    if (offset >= limit) break
    let parsed
    try {
      parsed = parseRecord(payload, offset, codec, limit)
    } catch (err) {
      // Eén onleesbaar record verwerpt NIET het hele frame: de recordgrens is
      // na een parsefout niet meer betrouwbaar te bepalen, dus stoppen we met
      // parseren en behouden we wat er al is. De rest telt als dropped.
      log('warn', 'record overgeslagen', { index: i + 1, error: err.message })
      break
    }
    records.push(parsed.record)
    offset = parsed.next
  }
  if (offset !== limit && records.length === count) {
    log('warn', 'onverwachte bytes na laatste record', { extra: limit - offset })
  }
  const dropped = count - records.length
  return { ok: true, codec, records, dropped }
}

/**
 * Stuur gedecodeerde records naar de web-app. Retourneert het aantal dat de
 * web-app duurzaam heeft geaccepteerd (0 bij fout = geen ACK zodat het device
 * opnieuw stuurt; -1 = geweigerd). Zonder WEB_INGEST_URL: lokaal modus
 * (selftest), ACK = alles.
 */
async function forwardToWeb(imei, codec, records) {
  const url = process.env.WEB_INGEST_URL
  if (!url) return records.length
  const key = process.env.TELTONIKA_INGEST_KEY ?? ''
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Ingest-Key': key },
      body: JSON.stringify({
        imei,
        codec: '0x' + codec.toString(16).toUpperCase(),
        records: records.map((r) => ({
          timestamp: r.timestamp ?? new Date().toISOString(),
          latitude: r.lat,
          longitude: r.lon,
          speedMps: r.speed != null ? r.speed / 3.6 : null,
          altitude: r.altitude ?? null,
          heading: r.angle ?? null,
          satellites: r.satellites ?? null,
          priority: r.priority ?? null,
          io: r.io ?? null,
        })),
      }),
      signal: AbortSignal.timeout(12000),
    })
    if (res.status === 401 || res.status === 403) {
      // Niet-geautoriseerd / ingetrokken / rate-limited: log zonder payload.
      const body = await res.text()
      log('warn', 'ingest refused', { imei, status: res.status, detail: body.slice(0, 200) })
      return -1
    }
    if (!res.ok) {
      const body = await res.text().catch(() => '')
      log('warn', 'ingest http error', { imei, status: res.status, detail: body.slice(0, 200) })
      return 0
    }
    const data = await res.json().catch(() => null)
    const accepted = typeof data?.accepted === 'number' ? data.accepted : 0
    log('debug', 'ingest response', { imei, status: res.status, accepted })
    return accepted
  } catch (err) {
    log('warn', 'ingest push failed', { imei, error: err.message })
    return 0
  }
}

/**
 * Verwerk een frame: parse -> push naar web -> geef aantal duurzaam
 * geaccepteerde records terug. Er wordt pas ge-ACK'd als deze functie een
 * getal >= 0 teruggeeft; een exception levert 0 op (geen ACK -> herverzending).
 */
async function handleFrame(imei, payload) {
  const parsed = parsePayload(payload)
  if (!parsed.ok) {
    log('warn', 'payload rejected', { imei, reason: parsed.reason })
    return { accepted: 0, invalid: true }
  }
  const { codec, records, dropped } = parsed

  for (const record of records) {
    const entry = { imei, codec: '0x' + codec.toString(16).toUpperCase(), receivedAt: new Date().toISOString(), ...record }
    recent.push(entry)
    if (recent.length > MAX_RECENT) recent.shift()
    const device = devices.get(imei) ?? { imei, firstSeen: entry.receivedAt, recordCount: 0 }
    devices.set(imei, {
      ...device,
      lastSeen: entry.receivedAt,
      lastRecord: record,
      recordCount: (device.recordCount ?? 0) + 1,
    })
    if (LOG_RAW) {
      log('debug', 'record', {
        imei, codec: entry.codec, lat: record.lat, lon: record.lon,
        sats: record.satellites, speed: record.speed, ts: record.timestamp,
      })
    }
  }

  const accepted = await forwardToWeb(imei, codec, records)
  if (accepted < 0) return { accepted: -1, invalid: false }
  // Overgeslagen (onleesbare) records tellen wél mee voor de ACK: ze worden
  // permanent verworpen, maar het frame wordt geacknowledged zodat het device
  // niet eindeloos hetzelfde onverwerkbare frame opnieuw stuurt.
  return { accepted: Math.max(0, Math.min(accepted, records.length)) + dropped, invalid: false }
}

function frameAcc(count) {
  const reply = Buffer.alloc(4)
  reply.writeUInt32BE(count, 0)
  return reply
}

function writeSafe(socket, buf) {
  if (!socket.destroyed && !socket.writableEnded && socket.writable) socket.write(buf)
}

// Ruwe open-sockets (ook vóór de IMEI-handshake) — bescherming tegen scan-storms.
let openSockets = 0

function setupSocket(socket) {
  let imei = null
  let buffer = Buffer.alloc(0)
  let badFrames = 0
  let stopped = false
  const remote = `${socket.remoteAddress}:${socket.remotePort}`
  openSockets++
  log('info', 'connection opened', { remote, openSockets })

  if (openSockets > MAX_CONCURRENT_CONNECTIONS) {
    log('warn', 'connection limit reached, rejecting', { remote, limit: MAX_CONCURRENT_CONNECTIONS })
    openSockets--
    socket.on('error', () => {})
    socket.destroy()
    return
  }

  // TCP keepalive: detecteert dode peers (NAT-timeouts, weggevallen modems)
  // zonder actieve verbindingen te verbreken.
  socket.setKeepAlive(true, KEEPALIVE_MS)
  socket.setNoDelay(true)

  // Handshake-timeout: zonder IMEI-handshake binnen Xs is de verbinding
  // verdacht (scanner/probe) -> sluiten.
  const handshakeTimer = setTimeout(() => {
    if (imei === null) {
      log('warn', 'handshake timeout, closing', { remote, timeoutS: HANDSHAKE_TIMEOUT_S })
      socket.destroy()
    }
  }, HANDSHAKE_TIMEOUT_S * 1000)

  // Incomplete-frame-timeout: gedeeltelijk frame + stilte = corrupte stroom.
  let partialTimer = null
  const armPartialTimer = () => {
    if (partialTimer) clearTimeout(partialTimer)
    partialTimer = null
    if (buffer.length > 0) {
      partialTimer = setTimeout(() => {
        log('warn', 'incomplete frame timeout, resetting stream', {
          imei, remote, bufferedBytes: buffer.length, timeoutS: PARTIAL_FRAME_TIMEOUT_S,
        })
        buffer = Buffer.alloc(0)
        socket.destroy() // device herverbindt vanzelf
      }, PARTIAL_FRAME_TIMEOUT_S * 1000)
    }
  }

  // Optionele idle-timeout (0 = uit). Zet dit NIET korter dan het langste
  // apparaatrapportage-interval; standaard uitgeschakeld.
  if (IDLE_TIMEOUT_S > 0) socket.setTimeout(IDLE_TIMEOUT_S * 1000)
  socket.on('timeout', () => {
    log('warn', 'idle timeout', { imei, remote, idleS: IDLE_TIMEOUT_S })
    socket.destroy()
  })

  /**
   * Verwerkt één binnenkomend TCP-chunk. `await`-punten (frame-verwerking en
   * de HTTP-push naar de web-app) maken dit asynchroon — daarom wordt deze
   * functie via `queue` strikt sequentieel per socket uitgevoerd, zodat twee
   * data-events nooit tegelijk in dezelfde buffer lezen/schrijven (wat ACK's
   * zou dupliceren of TCP-bytes zou overslaan).
   */
  async function processChunk(chunk) {
    if (stopped || socket.destroyed || socket.writableEnded) return
    buffer = Buffer.concat([buffer, chunk])
    const cur = imei ? connections.get(imei) : null
    if (cur && cur.socket === socket) cur.lastActivityAt = new Date().toISOString()
    if (LOG_RAW) log('debug', 'raw data', { remote, bytes: chunk.length, hex: chunk.toString('hex') })

    // ── 1) IMEI-handshake ────────────────────────────────────────────────
    if (imei === null && buffer.length >= 2) {
      const imeiLength = buffer.readUInt16BE(0)
      // FMC920-IMEI's zijn 15 cijfers; 6..20 dekt legacy-varianten.
      if (imeiLength < 6 || imeiLength > 20) {
        log('warn', 'imei handshake rejected (invalid length)', { remote, imeiLength })
        stopped = true
        writeSafe(socket, Buffer.from([0x00]))
        socket.end()
        return
      }
      if (buffer.length >= 2 + imeiLength) {
        const candidate = buffer.subarray(2, 2 + imeiLength).toString('ascii')
        if (/^\d{6,20}$/.test(candidate)) {
          imei = candidate
          buffer = buffer.subarray(2 + imeiLength)
          log('info', 'imei accepted', { imei, remote })
          const prev = devices.get(imei)
          devices.set(imei, {
            ...(prev ?? {}),
            imei,
            firstSeen: prev?.firstSeen ?? new Date().toISOString(),
            lastSeen: new Date().toISOString(),
            recordCount: prev?.recordCount ?? 0,
          })
          clearTimeout(handshakeTimer)
          registerConnection(imei, socket, remote)
          writeSafe(socket, Buffer.from([0x01]))
        } else {
          log('warn', 'imei handshake rejected', { remote, candidate: candidate.replace(/\D/g, '').slice(0, 20) })
          stopped = true
          writeSafe(socket, Buffer.from([0x00]))
          socket.end()
          return
        }
      }
    }

    // ── 2) Frames verwerken (meerdere frames per chunk, gedeeltelijke chunks wachten) ──
    while (imei !== null && !stopped && !socket.destroyed && buffer.length >= 9) {
      const preamble = buffer.readUInt32BE(0)
      const dataLength = buffer.readUInt32BE(4)
      if (preamble !== 0) {
        log('warn', 'bad preamble, buffer reset', { imei, remote })
        buffer = Buffer.alloc(0)
        break
      }
      if (dataLength === 0 || dataLength > MAX_PAYLOAD_BYTES) {
        log('error', 'implausible data length, stream reset', { imei, remote, dataLength })
        stopped = true
        buffer = Buffer.alloc(0)
        writeSafe(socket, frameAcc(0))
        socket.destroy()
        return
      }
      // Frame-indeling FMC920 (FW 04.00.00): preamble(4) | length(4) | payload | crc(4).
      // Auto-detect voor varianten met 4 leidende CRC-bytes tussen length en payload.
      // Codec12-commando-antwoord (feature 4.11): herkennen vóór de AVL-detectie,
      // anders sloopt de "unsupported codec"-tak de verbinding.
      if (buffer[8] === 0x0c) {
        const frameLength = 8 + dataLength + 2 // crc16 = 2 bytes bij Codec12
        if (buffer.length < frameLength) break // wacht op meer bytes
        const payload = buffer.subarray(8, 8 + dataLength)
        const crcGot = buffer.readUInt16BE(8 + dataLength)
        if (crc16(payload) === crcGot) {
          handleCodec12Response(imei, payload)
        } else {
          log('warn', 'codec12 response crc mismatch', { imei, remote })
        }
        buffer = buffer.subarray(frameLength)
        continue
      }
      let leadingCrc = -1
      const codecAt8 = buffer[8]
      if (codecAt8 === 0x08 || codecAt8 === 0x8e) leadingCrc = 0
      else if (buffer.length >= 13 && (buffer[12] === 0x08 || buffer[12] === 0x8e)) leadingCrc = 4
      else if (buffer.length < 13) break // nog niet genoeg bytes om te detecteren
      else {
        // Geen herkenbare codec aan het begin van het data-veld: geen FMC920-frame.
        log('warn', 'unsupported codec at frame start, stream reset', { imei, remote, byte: codecAt8 })
        stopped = true
        buffer = Buffer.alloc(0)
        writeSafe(socket, frameAcc(0))
        socket.destroy()
        return
      }
      const frameLength = 8 + leadingCrc + dataLength + 4
      if (buffer.length < frameLength) break // wacht op meer bytes (fragmentatie)

      const payload = buffer.subarray(8 + leadingCrc, 8 + leadingCrc + dataLength)
      const crc = buffer.readUInt32BE(8 + leadingCrc + dataLength)
      const expected = crc16(payload)
      const crcOk = crc === expected || crc === ((expected << 16) | expected) >>> 0

      let result
      if (!crcOk) {
        // CRC-fout => het frame is corrupt of gesplitst. NIET verwerken als
        // betrouwbare GPS-data en GEEN records ACK'en (Teltonika: 0 = herstel).
        log('error', 'crc mismatch, frame dropped', {
          imei, remote, got: crc.toString(16), expected: expected.toString(16),
        })
        result = { accepted: 0, invalid: true }
      } else {
        try {
          result = await handleFrame(imei, payload)
        } catch (err) {
          log('error', 'frame processing failed', { imei, error: err.message })
          result = { accepted: 0, invalid: true }
        }
      }

      // Teller: alleen ná verwerking bijwerken, zodat opeenvolgende foute
      // frames daadwerkelijk optellen (en een goed frame hem weer reset).
      if (result.invalid) badFrames++
      else badFrames = 0

      if (result.accepted < 0) {
        log('warn', 'device not authorized by web app, closing', { imei, remote })
        stopped = true
        writeSafe(socket, frameAcc(0))
        socket.end()
        return
      }
      log(result.invalid ? 'warn' : 'info', 'avl ack', {
        imei, accepted: result.accepted, records: payload[1] ?? 0, invalid: result.invalid,
      })
      writeSafe(socket, frameAcc(result.accepted))
      buffer = buffer.subarray(frameLength)

      if (badFrames >= MAX_CONSECUTIVE_BAD_FRAMES) {
        log('error', 'too many invalid frames, closing connection', {
          imei, remote, consecutive: badFrames,
        })
        stopped = true
        socket.destroy()
        return
      }
    }
    armPartialTimer()
  }

  // Serialize: nooit twee processChunk-calls tegelijk op dezelfde socket.
  let queue = Promise.resolve()
  socket.on('data', (chunk) => {
    queue = queue.then(() => processChunk(chunk)).catch((err) => {
      log('error', 'socket data processing failed', { imei, remote, error: err.message })
      stopped = true
      buffer = Buffer.alloc(0)
      socket.destroy()
    })
  })

  socket.on('error', (error) => log('error', 'socket error', { imei, remote, error: error.message }))
  socket.on('close', () => {
    stopped = true
    if (openSockets > 0) openSockets--
    if (partialTimer) clearTimeout(partialTimer)
    clearTimeout(handshakeTimer)
    unregisterConnection(imei ?? '', socket)
    log('info', 'connection closed', { imei, remote, openSockets })
  })
}

// TLS-optioneel: met GPS_TLS_CERT/KEY draait de listener op node:tls (zie
// DEPLOYMENT.md "Network security"). Zonder = plain TCP (alleen binnen VPN/APN
// of achter een TLS-terminerende proxy). Certificaat SAN moet overeenkomen met
// GPS_PUBLIC_HOST.
let tcpServer
if (TLS_CERT && TLS_KEY) {
  // TLS 1.2+ (FMC920 ondersteunt TLS 1.2); RSA-compatibele cipher-suite voor
  // oudere device-implementaties. Certificaat: RSA 2048 aanbevolen.
  // LET OP: compatibiliteit met een fysieke FMC920 is nog NIET geverifieerd.
  tcpServer = tls.createServer({
    cert: fsMod.readFileSync(TLS_CERT),
    key: fsMod.readFileSync(TLS_KEY),
    minVersion: 'TLSv1.2',
    ciphers: 'ECDHE-RSA-AES128-GCM-SHA256:ECDHE-RSA-AES256-GCM-SHA384:ECDHE-RSA-AES128-SHA256:AES128-GCM-SHA256',
  }, setupSocket)
  tcpServer.on('tlsClientError', (err) => log('warn', 'tls client error', { error: err.message }))
  log('info', 'TLS enabled for AVL listener', { cert: TLS_CERT })
} else {
  tcpServer = net.createServer(setupSocket)
}

tcpServer.listen(TCP_PORT, TCP_HOST, () =>
  log('info', 'AVL server listening', {
    host: TCP_HOST, port: TCP_PORT, idleTimeoutS: IDLE_TIMEOUT_S, tls: !!(TLS_CERT && TLS_KEY),
  })
)
tcpServer.on('error', (err) => {
  log('error', 'tcp server error', { host: TCP_HOST, port: TCP_PORT, error: err.message })
  process.exit(1)
})

// Graceful shutdown: stop met accepteren, sluit sockets af (devices herverbinden).
function shutdown(signal) {
  log('info', 'shutdown started', { signal, openConnections: connections.size })
  tcpServer.close()
  for (const [, c] of connections) c.socket.destroy()
  setTimeout(() => {
    log('info', 'shutdown complete', { signal })
    process.exit(0)
  }, 500)
}
process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))

function isLoopback(addr) {
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1'
}

// ── Uitgaande commando's (feature 4.11) ─────────────────────────────────────
// Teltonika GPRS-commando's via Codec 12 over de bestaande AVL-socket:
//   preamble(4)=0 | dataSize(4) | 0x0C | qty1(1)=1 | type(1)=0x05 |
//   cmdSize(2) | ASCII-command | qty2(1)=1 | crc16(2)
// Het apparaat antwoordt met type 0x06 (ok) of 0x11 (niet uitgevoerd) in
// hetzelfde formaat — zie handleCodec12Response.

/** Commando-type → ASCII (Teltonika FMC920 SMS/GPRS-commando's). */
const COMMAND_MAP = {
  get_status: () => 'getstatus',
  get_gps: () => 'getgps',
  get_io: () => 'getio',
  reboot: () => 'cpureset',
  dout_on: () => 'setdigout 1 1',
  dout_off: () => 'setdigout 1 0',
  // Puls: DOUT1 aan, na durationMs automatisch weer uit.
  dout_pulse: () => 'setdigout 1 1',
}

/** Bouw een Codec12-commandoframe rond een ASCII-commando. */
function buildCodec12Frame(ascii) {
  const cmd = Buffer.from(ascii, 'ascii')
  const data = Buffer.alloc(6 + cmd.length)
  data.writeUInt8(0x0c, 0) // codec id: 12
  data.writeUInt8(0x01, 1) // command quantity 1
  data.writeUInt8(0x05, 2) // type: command
  data.writeUInt16BE(cmd.length, 3)
  cmd.copy(data, 5)
  data.writeUInt8(0x01, 5 + cmd.length) // command quantity 2
  const crc = crc16(data)
  const frame = Buffer.alloc(8 + data.length + 2)
  frame.writeUInt32BE(0, 0) // preamble
  frame.writeUInt32BE(data.length, 4)
  data.copy(frame, 8)
  frame.writeUInt16BE(crc, 8 + data.length)
  return frame
}

// Commando-registry (in-memory; de listener is single-node).
const commands = new Map() // id -> {imei, type, ascii, status, ...}
let commandCounter = 0

function pruneCommands() {
  const cutoff = Date.now() - 60 * 60_000
  for (const [id, c] of commands) {
    if (Date.parse(c.createdAt) < cutoff) commands.delete(id)
  }
  if (commands.size > 500) {
    const ids = [...commands.keys()].slice(0, commands.size - 500)
    for (const id of ids) commands.delete(id)
  }
}

/**
 * Zet een commando in de wachtrij en schrijft het direct naar de actieve
 * socket van het apparaat. Retourneert {id, status} of {error}.
 */
function enqueueCommand(imei, commandType, params = {}) {
  const make = COMMAND_MAP[commandType]
  if (!make) return { error: `onbekend commando: ${commandType}`, status: 400 }
  const conn = connections.get(imei)
  if (!conn || conn.socket.destroyed || !conn.socket.writable) {
    return { error: 'not_connected', message: 'Apparaat heeft geen actieve verbinding', status: 409 }
  }
  const ascii = make(params)
  const id = `cmd-${Date.now()}-${++commandCounter}`
  const entry = {
    id, imei, type: commandType, ascii,
    status: 'sent',
    createdAt: new Date().toISOString(),
    sentAt: new Date().toISOString(),
    respondedAt: null,
    response: null,
  }
  commands.set(id, entry)
  pruneCommands()

  writeSafe(conn.socket, buildCodec12Frame(ascii))
  log('info', 'command sent', { imei, id, command: commandType, ascii })

  // DOUT1-puls: na de duur automatisch weer uit (max 10 s).
  if (commandType === 'dout_pulse') {
    const ms = Math.min(Math.max(Number(params.durationMs) || 1000, 50), 10_000)
    setTimeout(() => {
      const c = connections.get(imei)
      if (c && !c.socket.destroyed && c.socket.writable) {
        writeSafe(c.socket, buildCodec12Frame('setdigout 1 0'))
        log('info', 'dout pulse completed', { imei, ms })
      }
    }, ms)
  }
  return { id, status: entry.status, ascii }
}

/** Verwerk een binnenkomend Codec12-antwoord (0x06 ok / 0x11 niet uitgevoerd). */
function handleCodec12Response(imei, payload) {
  if (payload.length < 6 || payload[0] !== 0x0c) return
  const type = payload[2]
  const cmdSize = payload.readUInt16BE(3)
  if (payload.length < 5 + cmdSize + 1) return
  const ascii = payload.subarray(5, 5 + cmdSize).toString('ascii')

  // Match op het meest recente commando van deze IMEI met dezelfde ASCII.
  let match = null
  for (const c of commands.values()) {
    if (c.imei === imei && c.ascii === ascii && c.status === 'sent') {
      if (!match || c.sentAt > match.sentAt) match = c
    }
  }
  if (!match) {
    log('warn', 'codec12 response without matching command', { imei, ascii, type })
    return
  }
  match.status = type === 0x06 ? 'acknowledged' : 'rejected'
  match.respondedAt = new Date().toISOString()
  match.response = ascii
  log('info', 'command response', { imei, id: match.id, status: match.status, type })
}

// Interne status-/health-server. Bewust GEEN openbare API: de payload bevat
// IMEI's, posities en laatste records -> alleen toegankelijk vanaf loopback
// (GPS_HTTP_HOST default 127.0.0.1, plus een runtime-check als verdediging
// tegen per ongeluk 0.0.0.0).
const httpServer = http.createServer((req, res) => {
  const peer = req.socket.remoteAddress
  if (!isLoopback(peer)) {
    log('warn', 'status server access denied (non-loopback)', { peer, url: req.url })
    res.statusCode = 403
    res.end('forbidden')
    return
  }
  if (req.url === '/health') {
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({
      status: 'ok',
      service: 'gps-tcp',
      version: '1.2.0',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.round(process.uptime()),
      openConnections: connections.size,
      knownDevices: devices.size,
      recentRecords: recent.length,
      tls: !!(TLS_CERT && TLS_KEY),
    }))
    return
  }
  if (req.url === '/api/devices') {
    res.setHeader('Content-Type', 'application/json')
    const devList = [...devices.values()].map((d) => ({
      ...d,
      connected: connections.has(d.imei),
      connection: connections.has(d.imei)
        ? { connectedAt: connections.get(d.imei).connectedAt, lastActivityAt: connections.get(d.imei).lastActivityAt, remote: connections.get(d.imei).remote }
        : null,
    }))
    res.end(JSON.stringify({ devices: devList, recent: recent.slice(-50).reverse() }))
    return
  }
  // Uitgaande commando's (feature 4.11) — alleen loopback (hierboven gecheckt).
  if (req.url === '/command' && req.method === 'POST') {
    let body = ''
    req.on('data', (c) => { body += c })
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json')
      if (LOG_RAW) log('debug', 'command body received', { bytes: body.length, head: body.slice(0, 80) })
      try {
        const { imei, command, params } = JSON.parse(body)
        if (!imei || !command) {
          res.statusCode = 400
          res.end(JSON.stringify({ error: 'imei en command verplicht' }))
          return
        }
        const result = enqueueCommand(String(imei), String(command), params ?? {})
        // Let op: result.status is de COMMANDO-status ('sent'); de HTTP-status
        // is 400/409 bij een fout, anders 200.
        res.statusCode = result.error ? (result.status ?? 400) : 200
        res.end(JSON.stringify(result))
      } catch (err) {
        log('warn', 'command post failed', { error: err instanceof Error ? err.message : String(err) })
        res.statusCode = 400
        res.end(JSON.stringify({ error: 'ongeldige JSON', detail: err instanceof Error ? err.message : String(err) }))
      }
    })
    return
  }
  if (req.url?.startsWith('/command?id=') && req.method === 'GET') {
    const id = new URL(req.url, 'http://localhost').searchParams.get('id')
    const entry = id ? commands.get(id) : null
    res.setHeader('Content-Type', 'application/json')
    if (!entry) {
      res.statusCode = 404
      res.end(JSON.stringify({ error: 'niet gevonden' }))
      return
    }
    res.end(JSON.stringify(entry))
    return
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  res.end(`<!doctype html><html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Teltonika - live</title><style>
body{font-family:system-ui,sans-serif;background:#0e1621;color:#e8eef4;margin:0;padding:24px}
h1{font-size:20px} h2{font-size:14px;text-transform:uppercase;letter-spacing:.06em;color:#8fa5b3;margin:22px 0 8px}
table{width:100%;border-collapse:collapse;font-size:13px}
th,td{text-align:left;padding:8px 10px;border-bottom:1px solid #24323f}
th{color:#8fa5b3;font-weight:600}
.pill{background:#14372c;color:#3fe0a4;border-radius:999px;padding:3px 10px;font-size:11px}
.empty{color:#8fa5b3;padding:18px 0}
</style></head><body>
<h1>Teltonika AVL - live status</h1>
<p class="empty">Alleen bereikbaar vanaf deze server (loopback). TCP:${TCP_PORT} (AVL, codec 8 + 8E) - HTTP:${HTTP_PORT}</p>
<h2>Devices</h2><table id="devices"><thead><tr><th>IMEI</th><th>Laatst gezien</th><th>Records</th><th>Positie</th></tr></thead><tbody></tbody></table>
<h2>Laatste records</h2><table id="records"><thead><tr><th>Ontvangen</th><th>IMEI</th><th>Codec</th><th>Tijd</th><th>Positie</th><th>Speed</th></tr></thead><tbody></tbody></table>
<script>
async function refresh(){
  try{
    const r = await fetch('/api/devices'); const d = await r.json();
    document.querySelector('#devices tbody').innerHTML = d.devices.map(x=>\`<tr><td><b>\${x.imei}</b></td><td>\${x.lastSeen||'-'}</td><td><span class="pill">\${x.recordCount||0}</span></td><td>\${x.lastRecord && x.lastRecord.lat!==undefined && x.lastRecord.lat!==0 ? x.lastRecord.lat.toFixed(5)+', '+x.lastRecord.lon.toFixed(5) : 'geen fix'}</td></tr>\`).join('') || '<tr><td colspan="4" class="empty">Nog geen devices verbonden</td></tr>';
    document.querySelector('#records tbody').innerHTML = d.recent.map(x=>\`<tr><td>\${x.receivedAt}</td><td>\${x.imei}</td><td>\${x.codec}</td><td>\${x.timestamp||'-'}</td><td>\${x.lat!==undefined&&x.lat!==0 ? x.lat.toFixed(5)+', '+x.lon.toFixed(5) : (x.note||'geen fix')}</td><td>\${x.speed!==undefined?x.speed+' km/h':'-'}</td></tr>\`).join('') || '<tr><td colspan="6" class="empty">Nog geen records</td></tr>';
  }catch(e){ console.error(e) }
}
refresh(); setInterval(refresh, 3000);
</script></body></html>`)
})

httpServer.on('error', (err) => log('error', 'http status server error', { host: HTTP_HOST, port: HTTP_PORT, error: err.message }))
httpServer.listen(HTTP_PORT, HTTP_HOST, () =>
  log('info', 'status server listening', { host: HTTP_HOST, port: HTTP_PORT })
)
