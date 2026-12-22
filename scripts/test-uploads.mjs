// E2E-test voor het uploadsysteem (/api/uploads).
//
// Vereist: server draait op BASE_URL (default http://localhost:3000).
//
// Gedekte gevallen:
//   1  ongeauthenticeerd -> 401
//   2  geldige afbeelding (PNG) -> 201 + metadata + serveerbaar (200, inline)
//   3  Range-request -> 206 met Content-Range
//   4  verboden bestandstype -> 415
//   5  te groot bestand (>10 MB) -> 413
//   6  onbekende/ontoegankelijke entiteit -> 404
//   7  lijst toont de upload; batch-variant (entityIds) werkt
//   8  verwijderen -> daarna 404
//
//   node scripts/test-uploads.mjs
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const adminEmail = process.env.ADMIN_EMAIL ?? "admin@gps.local";
const adminPass = process.env.ADMIN_PASSWORD ?? "Admin123!";

let failures = 0;
let checks = 0;
function check(name, ok, detail = "") {
  checks++;
  console.log(`${ok ? "PASS" : "FAIL"}: ${name}${detail ? " - " + detail : ""}`);
  if (!ok) failures++;
}

// 1x1 PNG
const PNG_B64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const PNG_BYTES = Buffer.from(PNG_B64, "base64");

function uploadForm(entityType, entityId, file) {
  const form = new FormData();
  form.append("entityType", entityType);
  form.append("entityId", entityId);
  form.append("file", file);
  return form;
}

async function main() {
  // 1) ongeauthenticeerd
  {
    const res = await fetch(`${BASE}/api/uploads?entityType=vehicle&entityId=x`);
    check("ongeauthenticeerd -> 401", res.status === 401, `status=${res.status}`);
    await res.text().catch(() => {});
  }

  const loginRes = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identifier: adminEmail, password: adminPass }),
  });
  if (!loginRes.ok) throw new Error(`login faalde: ${loginRes.status}`);
  const cookie = loginRes.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const H = { Cookie: cookie };

  // Testvoertuig aanmaken als entiteit
  const stamp = Date.now();
  const vehRes = await fetch(`${BASE}/api/vehicles`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ name: `upload-test-${stamp}`, licensePlate: `UPL-${stamp % 10000}` }),
  });
  const veh = await vehRes.json();
  const vehId = veh.id ?? veh.vehicle?.id;
  if (!vehId) throw new Error(`geen testvoertuig: ${JSON.stringify(veh).slice(0, 120)}`);

  // 2) geldige PNG
  let docId = null;
  {
    const res = await fetch(`${BASE}/api/uploads`, {
      method: "POST",
      headers: H,
      body: uploadForm("vehicle", vehId, new Blob([PNG_BYTES], { type: "image/png" })),
    });
    const body = await res.json();
    check("PNG-upload -> 201 + metadata", res.status === 201 && !!body.document?.id,
      `status=${res.status} id=${body.document?.id ?? "-"}`);
    check("metadata klopt (mime/size/kind)",
      body.document?.mimeType === "image/png" && body.document?.sizeBytes === PNG_BYTES.length &&
        body.document?.kind === "photo",
      `mime=${body.document?.mimeType} kind=${body.document?.kind}`);
    docId = body.document?.id ?? null;
  }

  // 3) serveerbaar + Range
  if (docId) {
    const res = await fetch(`${BASE}/api/uploads/${docId}`, { headers: H });
    const buf = Buffer.from(await res.arrayBuffer());
    check("bestand serveerbaar (200, inline, bytes kloppen)",
      res.status === 200 && res.headers.get("content-type") === "image/png" &&
        buf.equals(PNG_BYTES),
      `status=${res.status} len=${buf.length}`);
    check("Content-Disposition inline voor foto",
      (res.headers.get("content-disposition") ?? "").startsWith("inline"));

    const r2 = await fetch(`${BASE}/api/uploads/${docId}`, {
      headers: { ...H, Range: "bytes=0-9" },
    });
    check("Range-request -> 206 met Content-Range",
      r2.status === 206 && (r2.headers.get("content-range") ?? "").startsWith("bytes 0-9/"),
      `status=${r2.status} range=${r2.headers.get("content-range")}`);
    await r2.arrayBuffer();
  }

  // 4) verboden type
  {
    const res = await fetch(`${BASE}/api/uploads`, {
      method: "POST",
      headers: H,
      body: uploadForm("vehicle", vehId, new Blob([Buffer.from("MZ...")], { type: "application/x-msdownload" })),
    });
    check("verboden bestandstype -> 415", res.status === 415, `status=${res.status}`);
    await res.text().catch(() => {});
  }

  // 5) te groot
  {
    const big = Buffer.alloc(11 * 1024 * 1024, 7);
    const res = await fetch(`${BASE}/api/uploads`, {
      method: "POST",
      headers: H,
      body: uploadForm("vehicle", vehId, new Blob([big], { type: "image/png" })),
    });
    check("bestand > 10 MB -> 413", res.status === 413, `status=${res.status}`);
    await res.text().catch(() => {});
  }

  // 6) onbekende entiteit
  {
    const res = await fetch(`${BASE}/api/uploads`, {
      method: "POST",
      headers: H,
      body: uploadForm("vehicle", "00000000-0000-0000-0000-000000000000",
        new Blob([PNG_BYTES], { type: "image/png" })),
    });
    check("onbekende entiteit -> 404", res.status === 404, `status=${res.status}`);
    await res.text().catch(() => {});
  }

  // 7) lijst + batch
  {
    const res = await fetch(`${BASE}/api/uploads?entityType=vehicle&entityId=${vehId}&kind=photo`, {
      headers: H,
    });
    const body = await res.json();
    check("lijst toont de upload", res.ok && body.documents?.length === 1,
      `docs=${body.documents?.length ?? "?"}`);

    const res2 = await fetch(
      `${BASE}/api/uploads?entityType=vehicle&entityIds=${vehId},00000000-0000-0000-0000-000000000000&kind=photo`,
      { headers: H }
    );
    const body2 = await res2.json();
    check("batch (entityIds) filtert op toegankelijke entiteiten",
      res2.ok && body2.documents?.length === 1, `docs=${body2.documents?.length ?? "?"}`);
  }

  // 8) verwijderen
  if (docId) {
    const del = await fetch(`${BASE}/api/uploads/${docId}`, { method: "DELETE", headers: H });
    check("verwijderen -> 200", del.status === 200, `status=${del.status}`);
    const after = await fetch(`${BASE}/api/uploads/${docId}`, { headers: H });
    check("na verwijderen -> 404", after.status === 404, `status=${after.status}`);
    await after.text().catch(() => {});
  }

  // opruimen: testvoertuig
  await fetch(`${BASE}/api/vehicles/${vehId}?permanent=true&confirm=true`, {
    method: "DELETE",
    headers: H,
  }).catch(() => {});

  console.log(`\nUpload-tests: ${checks - failures}/${checks} geslaagd`);
  return failures === 0;
}

main()
  .then((ok) => process.exit(ok ? 0 : 1))
  .catch((err) => {
    console.error("TEST CRASH:", err.message);
    process.exit(1);
  });
