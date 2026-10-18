import path from "path";
import fs from "fs";

export const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(process.cwd(), "uploads");
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

export const MAX_BYTES = 10 * 1024 * 1024; // 10 MB

export const ALLOWED_MIMES = new Set([
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
  "application/pdf",
  "text/plain",
  "text/markdown",
  "application/zip",
]);

// Resolve a client-supplied /uploads/ URL to a stored filename, or null if
// forged (must be a file WE stored — never trust a raw path).
export function resolveUploadUrl(url) {
  if (typeof url !== "string" || !url.startsWith("/uploads/")) return null;
  const filename = path.basename(url.slice("/uploads/".length));
  if (!filename || filename.includes("..")) return null;
  const abs = path.join(UPLOAD_DIR, filename);
  if (!abs.startsWith(UPLOAD_DIR)) return null;
  try {
    if (!fs.statSync(abs).isFile()) return null;
  } catch {
    return null;
  }
  return filename;
}

// Validate a client-supplied attachment descriptor and resolve it to a
// DB-ready row. Rejects forged URLs (must be a file WE stored) so a client
// can't point messages at arbitrary paths.
export function toAttachmentRow(att) {
  if (!att || typeof att !== "object") return null;
  const { url, name, mimeType, size } = att;
  const filename = resolveUploadUrl(url);
  if (!filename) return null;
  if (typeof mimeType !== "string" || !ALLOWED_MIMES.has(mimeType)) return null;
  if (!Number.isInteger(size) || size <= 0 || size > MAX_BYTES) return null;
  return {
    url: `/uploads/${filename}`,
    name: typeof name === "string" && name.trim() ? name.trim().slice(0, 120) : filename,
    mimeType,
    size,
  };
}

export function isImage(mimeType) {
  return typeof mimeType === "string" && mimeType.startsWith("image/");
}
