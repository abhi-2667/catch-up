import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Resolve against THIS file (server/uploads), never process.cwd() — starting
// the server from the project root would otherwise silently split uploads
// across two directories (files land where serving never looks).
export const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(__dirname, "..", "uploads");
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

// Delete the stored file behind an attachment URL (best-effort — used when
// a message is soft-deleted, so the bytes don't outlive the message).
export function removeUploadFile(url) {
  const filename = typeof url === "string" && url.startsWith("/uploads/") ? path.basename(url.slice(10)) : null;
  if (!filename) return;
  try {
    fs.unlinkSync(path.join(UPLOAD_DIR, filename));
  } catch {}
}

// Boot sweep: delete files no DB row references anymore (crashed deletes,
// stray copies, replaced avatars/room images). Files younger than minAgeMs
// are skipped so an in-flight send can't lose its upload to a restart race.
//
// Reference sources must cover EVERY table storing /uploads/ URLs — message
// attachments, user avatars, AND group-room images. Missing any class means
// the sweep silently deletes live files (an earlier version ate avatar
// images because only Attachment rows were counted).
//
// Returns { removed, repaired }: `repaired` counts avatar/image rows whose
// file had already vanished — they're nulled so the UI falls back to the
// initials / hash tile instead of rendering a permanently broken image.
export async function sweepOrphanUploads(prisma, { minAgeMs = 60 * 60 * 1000 } = {}) {
  const fsp = await import("fs/promises");
  let files;
  try {
    files = await fsp.readdir(UPLOAD_DIR);
  } catch {
    return { removed: 0, repaired: 0 }; // dir unreadable → change nothing
  }

  const [attRows, avatarRows, channelRows] = await Promise.all([
    prisma.attachment.findMany({ select: { url: true } }),
    prisma.user.findMany({ where: { avatarUrl: { not: null } }, select: { id: true, avatarUrl: true } }),
    prisma.channel.findMany({ where: { imageUrl: { not: null } }, select: { id: true, imageUrl: true } }),
  ]);
  const referenced = new Set(
    [...attRows.map((r) => r.url), ...avatarRows.map((r) => r.avatarUrl), ...channelRows.map((r) => r.imageUrl)]
      .filter((u) => typeof u === "string" && u.startsWith("/uploads/"))
      .map((u) => path.basename(u))
  );

  // self-heal: image rows pointing at files that are already gone
  const orphans = [
    ...avatarRows.map((r) => ({
      url: r.avatarUrl,
      clear: () => prisma.user.update({ where: { id: r.id }, data: { avatarUrl: null } }),
    })),
    ...channelRows.map((r) => ({
      url: r.imageUrl,
      clear: () => prisma.channel.update({ where: { id: r.id }, data: { imageUrl: null } }),
    })),
  ];
  let repaired = 0;
  for (const o of orphans) {
    const filename = path.basename(o.url);
    if (!filename) continue;
    try {
      await fsp.stat(path.join(UPLOAD_DIR, filename));
    } catch {
      await o.clear().catch(() => {});
      repaired++;
    }
  }

  if (files.length === 0) return { removed: 0, repaired };

  const cutoff = Date.now() - minAgeMs;
  let removed = 0;
  for (const f of files) {
    if (f === ".gitkeep" || referenced.has(f)) continue;
    const abs = path.join(UPLOAD_DIR, f);
    try {
      const st = await fsp.stat(abs);
      if (st.mtimeMs > cutoff) continue;
      await fsp.unlink(abs);
      removed++;
    } catch {}
  }
  return { removed, repaired };
}
