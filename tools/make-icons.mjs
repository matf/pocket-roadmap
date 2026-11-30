// Draws the app icon (three progress bars on blue) as PNG, without dependencies.
// Run: node tools/make-icons.mjs
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const BG = [47, 111, 228];
const FG = [255, 255, 255];
const DIM = [255, 255, 255, 110];
// bars: y (0..1), length (0..1); each with a filled part
const BARS = [
  { y: 0.30, done: 1.0 },
  { y: 0.50, done: 0.72 },
  { y: 0.70, done: 0.42 },
];

function inside(x, y, size, maskable) {
  // icon content (bars) in unit coordinates
  const u = x / size, v = y / size;
  const pad = maskable ? 0.24 : 0.2;
  const h = 0.105;
  for (const b of BARS) {
    if (v < b.y - h / 2 || v > b.y + h / 2) continue;
    const r = h / 2;
    const x0 = pad, x1 = 1 - pad;
    const cx = Math.min(Math.max(u, x0 + r), x1 - r);
    if ((u - cx) ** 2 + (v - b.y) ** 2 > r * r) continue;
    return u <= x0 + (x1 - x0) * b.done ? 'fg' : 'dim';
  }
  return 'bg';
}

function png(size, maskable = false) {
  const S = 4; // supersampling
  const rows = [];
  for (let y = 0; y < size; y++) {
    const row = Buffer.alloc(1 + size * 4);
    for (let x = 0; x < size; x++) {
      let acc = [0, 0, 0, 0];
      for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) {
        const px = x + (sx + 0.5) / S, py = y + (sy + 0.5) / S;
        const k = inside(px, py, size, maskable);
        let c = BG.concat(255);
        if (k === 'fg') c = FG.concat(255);
        if (k === 'dim') {
          const a = DIM[3] / 255;
          c = BG.map((b, i) => Math.round(b * (1 - a) + DIM[i] * a)).concat(255);
        }
        for (let i = 0; i < 4; i++) acc[i] += c[i];
      }
      acc.forEach((v, i) => { row[1 + x * 4 + i] = Math.round(v / (S * S)); });
    }
    rows.push(row);
  }
  const raw = Buffer.concat(rows);
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ]);
}

const TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0;
});
function crc32(buf) { let c = 0xffffffff; for (const b of buf) c = TABLE[(c ^ b) & 0xff] ^ (c >>> 8); return c ^ 0xffffffff; }

writeFileSync(new URL('../icons/icon-180.png', import.meta.url), png(180));
writeFileSync(new URL('../icons/icon-192.png', import.meta.url), png(192));
writeFileSync(new URL('../icons/icon-512.png', import.meta.url), png(512, true));
