import { loadEnv } from "./lib/env.mjs";
loadEnv(); // gedeelde .env-lader (D20)

const res = await fetch("http://localhost:3000/api/ingest/teltonika", {
  method: "POST",
  headers: { "Content-Type": "application/json", "X-Ingest-Key": process.env.TELTONIKA_INGEST_KEY ?? "" },
  body: JSON.stringify({
    imei: "868618088364708",
    codec: "0x8E",
    records: [
      { timestamp: "2026-11-04T15:28:21.000Z", latitude: 0, longitude: 0, speedMps: 0, satellites: 0, priority: 0, io: [] },
      { timestamp: "+135763-11-27T17:45:05.806Z", latitude: 2.2, longitude: 0.09, speedMps: 22, satellites: 32, priority: 240, io: [] },
    ],
  }),
});
const text = await res.text();
console.log("status:", res.status);
console.log("body:", text.slice(0, 500));
