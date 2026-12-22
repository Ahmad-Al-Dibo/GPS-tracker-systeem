// Frame-analysetool voor FMC920 AVL-frames (audit D19: twee gekopieerde
// analyse-tools → één; vervangt ook het kapotte scripts/analyze-frame.mts dat
// een niet-bestaand teltonika/server.log las — T3).
//
// Doet beide analyses:
//   1. discoverie: zoekt lat/lon-paren en 2026-timestamps in ruwe bytes;
//   2. strategie-probe: probeert meerdere GPS-groottes/IO-formaten en
//      rapporteert welke structuur de records consistent parseert.
//
// Gebruik:
//   node teltonika/analyze-frame.mjs                 # ingebouwde sample-frame
//   node teltonika/analyze-frame.mjs <hex>           # ruwe hex-invoer
//   node teltonika/analyze-frame.mjs --log <pad>     # eerste "ruwe data"-regel uit een log
import { readFileSync } from "node:fs";

// ── Invoer ──────────────────────────────────────────────────────────────────
const args = process.argv.slice(2);
let hex = null;

if (args[0] === "--log" && args[1]) {
  const log = readFileSync(args[1], "utf8");
  const line = log.split("\n").find((l) => l.includes("ruwe data"));
  if (!line) {
    console.error(`Geen "ruwe data"-regel gevonden in ${args[1]}`);
    process.exit(1);
  }
  const m = line.match(/\(([0-9]+) B\): ([0-9a-f]+)/);
  if (!m) {
    console.error("Hex-patroon niet gevonden in logregel");
    process.exit(1);
  }
  hex = m[2];
} else if (args[0]) {
  hex = args[0].replace(/\s+/g, "");
} else {
  // Ingebouwde sample-frame (historische FMC920-opname, zie Plan 04)
  hex = `00000000000004a98e0e000001a1a72cea080000000000000000000000000000000000f0000c000500ef0000f00100150400c800004502000500b5000000b6000000422df60043000000440000000200f100004fc000100000000000000000000001a1a72defc00000000000000000000000000000000000f0000c000500ef0000f00000150400c800004502000500b5000000b6000000422e3b0043000000440000000200f100004fc000100000000000000000000001a1a72e41c80000000000000000000000000000000000f0000c000500ef0000f00100150400c800004502000500b5000000b6000000422e590043000000440000000200f100004fc000100000000000000000000001a1a730fd000000000000000000000000000000000000f0000c000500ef0000f00000150400c800004502000500b5000000b6000000422e5e0043000000440000000200f100004fc000100000000000000000000001a1a7348f100000000000000000000000000000000000f0000c000500ef0000f00100150400c800004502000500b5000000b6000000422e510043000000440000000200f100004fc000100000000000000000000001a1a735ac3800000000000000000000000000000000000f0000c000500ef0000f00000150400c800004502000500b5000000b6000000422e640043000000440000000200f100004fc000100000000000000000000001a1a735d7300000000000000000000000000000000000f0000c000500ef0000f00100150400c800004502000500b5000000b6000000422e5d0043000000440000000200f100004fc000100000000000000000000001a1a736f4580000000000000000000000000000000000f0000c000500ef0000f00000150400c800004502000500b5000000b6000000422e390043000000440000000200f100004fc000100000000000000000000001a1a73ad48800000000000000000000000000000000000f0000c000500ef0000f00100150300c800004502000500b5000000b6000000422dfe0043000000440000000200f100004fc000100000000000000000000001a1a73cff3800000000000000000000000000000000000f0000c000500ef0000f00000150400c800004502000500b5000000b6000000422e390043000000440000000200f100004fc000100000000000000000000001a1a73d80200000000000000000000000000000000000f0000c000500ef0000f00100150300c800004502000500b5000000b6000000422e080043000000440000000200f100004fc000100000000000000000000001a1a73f49280000000000000000000000000000000000f0000c000500ef0000f00000150500c800004502000500b5000000b6000000422cd20043101200440059000200f100004fc000100000000000000000000001a1a747e060000000000000000000000000000000000000000c000500ef0000f00000150400c800004502000500b5000000b6000000422e6500430fde00440000000200f100004fc000100000000000000000000001a1a747e06a0000000000000000000000000000000000f0000c000500ef0000f00100150400c800004502000500b5000000b6000000422e5500430fdd00440000000200f100004fc00010000000000000000000e000013b3`;
}

const buf = Buffer.from(hex, "hex");
console.log(`Frame: ${buf.length} bytes${buf.length > 9 ? `, codec=0x${buf[8].toString(16)}, count=${buf[9]}` : ""}`);

// ── Analyse 1: discoverie (lat/lon-paren + 2026-timestamps) ────────────────
console.log("\n=== 1. Discoverie ===");

// zoek lat/lon-plausibele paren als int32 BE (NL: lat 50-54, lon 3-8)
const found = [];
for (let i = 0; i < buf.length - 8; i++) {
  const lon = buf.readInt32BE(i) / 1e7;
  const lat = buf.readInt32BE(i + 4) / 1e7;
  if (lat > 50 && lat < 54 && lon > 3 && lon < 8) {
    // timestamp 8 bytes vóór priority(1) vóór lat/lon → ts eindigt 13 bytes vóór lat
    const tsStart = i - 13;
    const ts = tsStart >= 0 ? Number(buf.readBigUInt64BE(tsStart)) : 0;
    const jaar = ts > 0 ? new Date(ts).toISOString() : "?";
    found.push({ offset: i, lat, lon, tsStart, jaar });
  }
}
console.log("gevonden lat/lon-paren:", found.length);
for (const f of found.slice(0, 6)) console.log(f);

// leid record-patroon af: scan elke offset op een 8-byte waarde in 2026
const hits = [];
for (let i = 0; i <= buf.length - 8; i++) {
  const ts = Number(buf.readBigUInt64BE(i));
  if (ts > 1760000000000 && ts < 1830000000000) {
    hits.push({ offset: i, iso: new Date(ts).toISOString() });
  }
}
console.log("2026-timestamp-hits:", hits.length);
hits.slice(0, 10).forEach((hit) => console.log(hit));
if (hits.length > 1) {
  const gaps = [...new Set(hits.slice(1).map((hit, index) => hit.offset - hits[index].offset))];
  console.log("afstanden tussen opeenvolgende ts-posities:", gaps);
}
if (hits.length > 0) {
  const start = Math.max(0, hits[0].offset - 30);
  console.log("bytes vóór eerste ts:", buf.subarray(start, hits[0].offset).toString("hex"));
  console.log("bytes na eerste ts:", buf.subarray(hits[0].offset + 8, hits[0].offset + 30).toString("hex"));
}

// ── Analyse 2: strategie-probe (GPS-grootte + IO-formaat) ──────────────────
console.log("\n=== 2. Strategie-probe ===");
if (buf.length < 10) {
  console.log("Buffer te kort voor strategie-analyse.");
  process.exit(0);
}

const NL_LAT_MIN = 50, NL_LAT_MAX = 54;
const NL_LON_MIN = 3, NL_LON_MAX = 8;

function isNetherlands(lat, lon) {
  return lat >= NL_LAT_MIN && lat <= NL_LAT_MAX && lon >= NL_LON_MIN && lon <= NL_LON_MAX;
}

function isZero(lat, lon) {
  return lat === 0 && lon === 0;
}

// Parse IO-sectie met verschillende count-formaten
function parseIo(buf, pos, idSize, countSize, hasNx) {
  const readCount = (o) => (countSize === 2 ? buf.readUInt16BE(o) : buf[o]);
  try {
    for (const vs of [1, 2, 4, 8]) {
      const n = readCount(pos);
      if (n > 100) return null; // onredelijk groot
      pos += countSize;
      for (let i = 0; i < n; i++) {
        pos += idSize + vs;
        if (pos > buf.length) return null;
      }
    }
    if (hasNx) {
      const nx = readCount(pos);
      if (nx > 100) return null;
      pos += countSize;
      for (let i = 0; i < nx; i++) {
        pos += idSize;
        const len = buf.readUInt16BE(pos);
        pos += 2 + len;
        if (pos > buf.length) return null;
      }
    }
    return pos;
  } catch {
    return null;
  }
}

const strategies = [
  { name: "GPS=24, idSize=2, countSize=2, nx=true", gpsSize: 24, idSize: 2, countSize: 2, hasNx: true },
  { name: "GPS=24, idSize=2, countSize=2, nx=false", gpsSize: 24, idSize: 2, countSize: 2, hasNx: false },
  { name: "GPS=24, idSize=1, countSize=1, nx=false", gpsSize: 24, idSize: 1, countSize: 1, hasNx: false },
  { name: "GPS=25, idSize=2, countSize=2, nx=true", gpsSize: 25, idSize: 2, countSize: 2, hasNx: true },
  { name: "GPS=25, idSize=2, countSize=2, nx=false", gpsSize: 25, idSize: 2, countSize: 2, hasNx: false },
  { name: "GPS=25, idSize=1, countSize=1, nx=false", gpsSize: 25, idSize: 1, countSize: 1, hasNx: false },
  { name: "GPS=26, idSize=2, countSize=2, nx=true", gpsSize: 26, idSize: 2, countSize: 2, hasNx: true },
  { name: "GPS=26, idSize=1, countSize=1, nx=false", gpsSize: 26, idSize: 1, countSize: 1, hasNx: false },
];

const recordCount = buf.length > 9 ? buf[9] : 0;
for (const strat of strategies) {
  console.log(`\n=== ${strat.name} ===`);
  let pos = 10; // na preamble(4)+len(4)+codec(1)+count(1)
  let okCount = 0;
  let nlCount = 0;
  let zeroCount = 0;
  let badCount = 0;
  const records = [];

  for (let r = 0; r < recordCount; r++) {
    if (pos + strat.gpsSize > buf.length) {
      console.log(`  Record ${r + 1}: buffer op (pos=${pos})`);
      break;
    }
    const ts = Number(buf.readBigUInt64BE(pos));
    const lat = buf.readInt32BE(pos + 13) / 1e7;
    const lon = buf.readInt32BE(pos + 9) / 1e7;
    const sats = buf[pos + 21];
    const speed = buf.readUInt16BE(pos + 22);

    const tsDate = new Date(ts);
    const tsValid = !Number.isNaN(tsDate.getTime()) && tsDate.getFullYear() >= 2020 && tsDate.getFullYear() <= 2030;

    records.push({ r: r + 1, pos, lat: lat.toFixed(4), lon: lon.toFixed(4), sats, speed, ts: tsValid ? tsDate.toISOString() : `INVALID(${ts})` });

    if (isNetherlands(lat, lon)) nlCount++;
    else if (isZero(lat, lon)) zeroCount++;
    else badCount++;
    if (tsValid) okCount++;

    // IO-sectie overslaan
    const ioStart = pos + strat.gpsSize;
    const nextPos = parseIo(buf, ioStart, strat.idSize, strat.countSize, strat.hasNx);
    if (nextPos === null) {
      console.log(`  Record ${r + 1}: IO-parse faalde op pos=${ioStart}`);
      break;
    }
    pos = nextPos;
  }

  console.log(`  Records: ${records.length}, geldige ts: ${okCount}, NL: ${nlCount}, 0/0: ${zeroCount}, slecht: ${badCount}`);
  for (const rec of records.slice(0, 5)) {
    console.log(`    #${rec.r} pos=${rec.pos} lat=${rec.lat} lon=${rec.lon} sats=${rec.sats} spd=${rec.speed} ts=${rec.ts}`);
  }
  if (records.length > 5) console.log(`    ... (${records.length - 5} meer)`);
}
