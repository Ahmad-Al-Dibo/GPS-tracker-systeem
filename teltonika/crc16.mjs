// CRC-16/IBM (poly 0x8005, reflected 0xA001, init 0x0000) — volgens de
// officiele Teltonika-wiki ("CRC-16/IBM is used"), geverifieerd tegen echte
// FMC920-frames: trailer = 00 00 + CRC16 BE (zie scripts/crc-investigation.mjs).
//
// ENIGE implementatie (audit D1): teltonika/server.mjs, teltonika/selftest.mjs
// en alle testscripts importeren dit. In de test-suite staat een bekende-vector
// assertie (CRC-16/ARC check value 0xBB3D voor "123456789") zodat stilzwijgende
// wijzigingen opvallen — de kopie in e2e-teltonika.mjs liep hierdoor al vast (T1).

/** @param {Buffer | Uint8Array} buf @returns {number} 16-bit CRC */
export function crc16(buf) {
  let crc = 0x0000
  for (const byte of buf) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xa001 : crc >>> 1
    }
  }
  return crc & 0xffff
}

export default crc16
