// Generate Catch Up install icons with the double reply mark.
import zlib from "node:zlib";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const dir = new URL("../public/", import.meta.url);

// CRC32 for PNG chunks
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function encodePng(size, pixelFn) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    const row = y * (size * 4 + 1);
    raw[row] = 0; // filter: none
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = pixelFn(x, y, size);
      const p = row + 1 + x * 4;
      raw[p] = r;
      raw[p + 1] = g;
      raw[p + 2] = b;
      raw[p + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function strokeDistance(x, y, start, end) {
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const t = Math.max(0, Math.min(1, ((x - start[0]) * dx + (y - start[1]) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - start[0] - t * dx, y - start[1] - t * dy);
}

const paths = [
  [[0.64, 0.35], [0.33, 0.35], [0.33, 0.55]],
  [[0.36, 0.65], [0.67, 0.65], [0.67, 0.45]],
];

function drawIcon(x, y, size, maskable) {
  const u = x / (size - 1);
  const v = y / (size - 1);
  const radius = 0.23;
  const nearX = Math.max(radius, Math.min(1 - radius, u));
  const nearY = Math.max(radius, Math.min(1 - radius, v));
  const edge = maskable ? 1 : Math.min(1, Math.max(0, (radius - Math.hypot(u - nearX, v - nearY)) * size + 1));
  const stroke = Math.min(...paths.flatMap(([start, middle, end]) => [
    strokeDistance(u, v, start, middle),
    strokeDistance(u, v, middle, end),
  ]));
  const ink = Math.min(1, Math.max(0, (0.039 - stroke) * size + 0.5));
  const base = [41, 85, 246];
  const mark = [250, 251, 255];
  return [...base.map((value, channel) => Math.round(value + (mark[channel] - value) * ink)), Math.round(255 * edge)];
}

for (const [name, size, maskable] of [
  ["icon-192.png", 192, false],
  ["icon-512.png", 512, false],
  ["catch-up-maskable-512.png", 512, true],
]) {
  writeFileSync(fileURLToPath(new URL(name, dir)), encodePng(size, (x, y) => drawIcon(x, y, size, maskable)));
}
