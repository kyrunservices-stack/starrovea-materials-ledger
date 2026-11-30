// Draws the app icons as PNG files with no dependencies (node:zlib only).
// Design: white tile, dark green title bar, then three black-outlined boxes
// (white Total, red Withdraw, green Add), matching the app itself.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icons');

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function draw(size) {
  const px = Buffer.alloc(size * size * 3, 255);
  const rect = (x0, y0, x1, y1, [r, g, b]) => {
    const X0 = Math.round(x0 * size), Y0 = Math.round(y0 * size);
    const X1 = Math.round(x1 * size), Y1 = Math.round(y1 * size);
    for (let y = Y0; y < Y1; y++) for (let x = X0; x < X1; x++) {
      const i = (y * size + x) * 3;
      px[i] = r; px[i + 1] = g; px[i + 2] = b;
    }
  };
  const BLACK = [0, 0, 0], WHITE = [255, 255, 255];
  const t = 0.022; // outline thickness
  // Title bar
  rect(0.16, 0.24, 0.84, 0.36, [11, 61, 30]);
  // Three boxes
  const fills = [WHITE, [179, 38, 30], [46, 125, 50]];
  const w = 0.2, gap = 0.04, top = 0.44, bottom = 0.76;
  fills.forEach((fill, i) => {
    const x0 = 0.16 + i * (w + gap);
    rect(x0, top, x0 + w, bottom, BLACK);
    rect(x0 + t, top + t, x0 + w - t, bottom - t, fill);
  });

  const raw = Buffer.alloc(size * (size * 3 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    px.copy(raw, y * (size * 3 + 1) + 1, y * size * 3, (y + 1) * size * 3);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 2; // 8-bit RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

fs.mkdirSync(OUT, { recursive: true });
for (const [name, size] of [['icon-192.png', 192], ['icon-512.png', 512], ['apple-touch-icon.png', 180]]) {
  fs.writeFileSync(path.join(OUT, name), draw(size));
  console.log('wrote', name);
}
