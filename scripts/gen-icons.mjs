// Generates PNG app icons (neon rings) without native deps. Run: node scripts/gen-icons.mjs
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const RINGS = [
  { r: 0.39, color: [255, 46, 136], start: 0, span: 0.72 },
  { r: 0.32, color: [34, 211, 238], start: 0.33, span: 0.68 },
  { r: 0.25, color: [250, 204, 21], start: 0.6, span: 0.7 },
  { r: 0.185, color: [168, 85, 247], start: 0.1, span: 0.66 },
];
const BG = [11, 11, 18];

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

function render(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const c = size / 2;
  const stroke = size * 0.035;
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let col = [...BG];
      const dx = x + 0.5 - c, dy = y + 0.5 - c;
      const d = Math.hypot(dx, dy) / size;
      const ang = ((Math.atan2(dy, dx) / (2 * Math.PI)) + 1) % 1;
      for (const ring of RINGS) {
        const dist = Math.abs(d - ring.r) * size;
        const rel = (ang - ring.start + 1) % 1;
        if (rel <= ring.span) {
          const a = Math.max(0, Math.min(1, stroke / 2 - dist + 0.5));
          if (a > 0) col = col.map((v, i) => v * (1 - a) + ring.color[i] * a);
        }
      }
      const dot = Math.max(0, Math.min(1, size * 0.08 - Math.hypot(dx, dy) + 0.5));
      if (dot > 0) col = col.map((v) => v * (1 - dot) + 255 * dot);
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = col[0]; raw[o + 1] = col[1]; raw[o + 2] = col[2]; raw[o + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

for (const [name, size] of [['icon-192.png', 192], ['icon-512.png', 512], ['apple-touch-icon.png', 180]]) {
  writeFileSync(new URL(`../public/${name}`, import.meta.url), render(size));
  console.log('wrote', name);
}
