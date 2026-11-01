// One-shot icon generator: writes public/icon-192.png and icon-512.png
// (indigo rounded square + white heart) with zero dependencies — a minimal
// PNG encoder over node:zlib. Run: node scripts/gen-icons.mjs
import zlib from "zlib";
import { writeFileSync, mkdirSync } from "fs";
import path from "path";
import { fileURLToPath } from "url";

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public");
mkdirSync(dir, { recursive: true });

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

// heart implicit function, normalized to [-1.4, 1.4]; inside → white on indigo
function inHeart(nx, ny) {
  const x = nx * 1.45;
  const y = -ny * 1.45 + 0.35; // flip + lift (screen y grows downward)
  const a = x * x + y * y - 1;
  return a * a * a - x * x * y * y * y <= 0;
}

function roundedRectMask(x, y, size) {
  const r = size * 0.22;
  const cx = Math.max(r, Math.min(size - 1 - r, x));
  const cy = Math.max(r, Math.min(size - 1 - r, y));
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

for (const size of [192, 512]) {
  const png = encodePng(size, (x, y, s) => {
    if (!roundedRectMask(x, y, s)) return [0, 0, 0, 0]; // transparent corners
    const nx = (x / (s - 1)) * 2 - 1;
    const ny = (y / (s - 1)) * 2 - 1;
    return inHeart(nx, ny) ? [255, 255, 255, 255] : [79, 70, 229, 255]; // indigo-600
  });
  const out = path.join(dir, `icon-${size}.png`);
  writeFileSync(out, png);
  console.log(`wrote ${out} (${png.length} bytes)`);
}
