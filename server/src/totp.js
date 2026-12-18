// Minimal RFC-6238 TOTP (time-based one-time passwords) on node:crypto —
// no dependency needed for HMAC-SHA1 + base32. Compatible with Google
// Authenticator, 1Password, Authy, etc. (SHA1, 6 digits, 30s step).
import crypto from "crypto";

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

// Authenticator secrets are as sensitive as passwords: encrypt them at rest
// so a leaked SQLite file doesn't hand over every user's second factor.
// Accepts the old plaintext form transparently for pre-existing rows.
const ENC_PREFIX = "enc1:";
function encryptionKey() {
  const raw = process.env.TOTP_ENCRYPTION_KEY || process.env.JWT_SECRET;
  if (!raw) throw new Error("TOTP_ENCRYPTION_KEY or JWT_SECRET must be set");
  return crypto.createHash("sha256").update(String(raw)).digest();
}
export function encryptTotpSecret(plain) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const ct = Buffer.concat([cipher.update(String(plain), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENC_PREFIX}${iv.toString("base64url")}:${tag.toString("base64url")}:${ct.toString("base64url")}`;
}
export function decryptTotpSecret(stored) {
  const s = String(stored ?? "");
  if (!s.startsWith(ENC_PREFIX)) return s; // legacy plaintext
  const [, ivB64, tagB64, ctB64] = s.split(":");
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(ivB64, "base64url"));
    decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(ctB64, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    return ""; // corrupted/tampered — verification will fail closed
  }
}

function base32Encode(buf) {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

function base32Decode(str) {
  const clean = String(str).toUpperCase().replace(/=+$/, "").replace(/\s/g, "");
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (const ch of clean) {
    const idx = B32.indexOf(ch);
    if (idx === -1) throw new Error("Invalid base32");
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

// 160-bit secret, standard for authenticator apps
export function generateTotpSecret() {
  return base32Encode(crypto.randomBytes(20));
}

function hotp(secretBytes, counter, digits = 6) {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac("sha1", secretBytes).update(buf).digest();
  const offset = h[h.length - 1] & 0x0f;
  const code =
    (((h[offset] & 0x7f) << 24) | (h[offset + 1] << 16) | (h[offset + 2] << 8) | h[offset + 3]) %
    10 ** digits;
  return String(code).padStart(digits, "0");
}

// Current code for a base32 secret. `digits`/`step` exist for RFC test
// vectors — real authenticator apps always use 6/30.
export function totp(secret, atMs = Date.now(), { step = 30, digits = 6 } = {}) {
  return hotp(base32Decode(secret), Math.floor(atMs / 1000 / step), digits);
}

// Accept the current window plus/minus one step for clock drift.
export function verifyTotp(secret, code, window = 1) {
  const clean = String(code ?? "").replace(/\s/g, "");
  if (!/^\d{6}$/.test(clean)) return false;
  const counter = Math.floor(Date.now() / 1000 / 30);
  for (let w = -window; w <= window; w++) {
    if (hotp(base32Decode(secret), counter + w) === clean) return true;
  }
  return false;
}

// otpauth:// URI the QR code encodes; also copy-pasteable into any app.
export function otpauthUri(username, secret, issuer = "Catch Up") {
  return (
    `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(username)}` +
    `?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`
  );
}
