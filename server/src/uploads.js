import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";
import { prisma } from "./prisma.js";
import { OBJECT_UPLOADS, putObject, readObject, deleteObject } from "./objectStorage.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Resolve against THIS file (server/uploads), never process.cwd() — starting
// the server from the project root would otherwise silently split uploads
// across two directories (files land where serving never looks).
export const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(__dirname, "..", "uploads");
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

export const MAX_BYTES = 10 * 1024 * 1024; // 10 MB
export const DATABASE_UPLOADS = process.env.UPLOAD_STORAGE === "database";
const DATABASE_UPLOAD_LIMIT = 100 * 1024 * 1024; // bounded portfolio storage
const OBJECT_UPLOAD_LIMIT = 2 * 1024 * 1024 * 1024;
export const DURABLE_UPLOADS = DATABASE_UPLOADS || OBJECT_UPLOADS;
export const UPLOAD_STORAGE_MODE = OBJECT_UPLOADS ? "object" : DATABASE_UPLOADS ? "database" : "filesystem";
const durableReady = { OR: [{ data: { not: null } }, { objectKey: { not: null }, objectReadyAt: { not: null } }] };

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

// Store files under the extension of their VERIFIED mime type — never the
// client's original filename. A forged `image/png` upload named "x.html"
// would otherwise be served by express.static as executable HTML (stored
// XSS), even though the multipart mime check passed.
export const EXT_FOR_MIME = new Map([
  ["image/jpeg", ".jpg"],
  ["image/png", ".png"],
  ["image/gif", ".gif"],
  ["image/webp", ".webp"],
  ["application/pdf", ".pdf"],
  ["text/plain", ".txt"],
  ["text/markdown", ".md"],
  ["application/zip", ".zip"],
]);
export const MIME_FOR_EXT = new Map([...EXT_FOR_MIME].map(([mime, ext]) => [ext, mime]));

// Best-effort magic-byte check. Multipart Content-Type is client-controlled,
// so a file claiming image/png could really be HTML; the stored extension is
// already safe, but rejecting the mismatch keeps bad files out entirely.
export function sniffMime(absPath) {
  let fd;
  try {
    fd = fs.openSync(absPath, "r");
    const buf = Buffer.alloc(16);
    const n = fs.readSync(fd, buf, 0, 16, 0);
    if (n >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
    if (n >= 4 && buf.subarray(0, 4).equals(Buffer.from([0x47, 0x49, 0x46, 0x38]))) return "image/gif";
    if (n >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
    if (n >= 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return "image/webp";
    if (n >= 4 && buf.toString("ascii", 0, 4) === "%PDF") return "application/pdf";
    if (n >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 0x03 || buf[2] === 0x05)) return "application/zip";
    // text formats have no reliable magic; treat NUL-free bytes as text
    if (!buf.subarray(0, n).includes(0)) return "text/plain";
    return null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch {}
    }
  }
}

// Does `declared` (from the multipart header) agree with the sniffed bytes?
export function mimeMatches(declared, actual) {
  if (!actual) return false;
  if (declared === actual) return true;
  // markdown is plain text on the wire
  return (declared === "text/markdown" || declared === "text/plain") && actual === "text/plain";
}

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
  const { url, name } = att;
  const filename = resolveUploadUrl(url);
  if (!filename) return null;
  // Trust the STORED file, not the client's metadata: the size comes from
  // stat and the mime from the extension we assigned at upload time. A client
  // can no longer claim a 1 KB PNG is a 10 MB ZIP.
  const ext = path.extname(filename).toLowerCase();
  const mimeType = MIME_FOR_EXT.get(ext);
  if (!mimeType || !ALLOWED_MIMES.has(mimeType)) return null;
  let size;
  try {
    size = fs.statSync(path.join(UPLOAD_DIR, filename)).size;
  } catch {
    return null;
  }
  if (!Number.isInteger(size) || size <= 0 || size > MAX_BYTES) return null;
  return {
    url: `/uploads/${filename}`,
    name: typeof name === "string" && name.trim() ? name.trim().slice(0, 120) : filename,
    mimeType,
    size,
  };
}

function storedFilename(url) {
  if (typeof url !== "string" || !url.startsWith("/uploads/")) return null;
  const filename = url.slice("/uploads/".length);
  return /^[a-zA-Z0-9_-]+\.[a-zA-Z0-9]+$/.test(filename) ? filename : null;
}

export async function resolveStoredUpload(url, db = prisma) {
  const filename = storedFilename(url);
  if (!filename) return null;
  const upload = await db.upload.findFirst({ where: { filename, ...durableReady }, select: { filename: true } });
  return upload?.filename ?? (DURABLE_UPLOADS ? null : resolveUploadUrl(url));
}

export async function storedAttachment(att, db = prisma) {
  const filename = storedFilename(att?.url);
  if (!filename) return null;
  const upload = await db.upload.findFirst({
    where: { filename, ...durableReady },
    select: { filename: true, mimeType: true, size: true },
  });
  if (!upload) return DURABLE_UPLOADS ? null : toAttachmentRow(att);
  return {
    url: "/uploads/" + upload.filename,
    name: typeof att.name === "string" && att.name.trim() ? att.name.trim().slice(0, 120) : upload.filename,
    mimeType: upload.mimeType,
    size: upload.size,
  };
}

export async function persistUpload(record, diskPath, db = prisma) {
  if (!DURABLE_UPLOADS) return db.upload.create({ data: record });
  const bytes = await fs.promises.readFile(diskPath);
  if (OBJECT_UPLOADS) {
    // Reserve space before transferring bytes. The pending row makes interrupted
    // uploads discoverable by cleanup, but cannot be attached or downloaded.
    const objectKey = "catch-up/" + record.filename;
    const reserved = await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(78192347)`;
      const usage = await tx.upload.aggregate({ where: { objectKey: { not: null } }, _sum: { size: true } });
      if ((usage._sum.size ?? 0) + bytes.length > OBJECT_UPLOAD_LIMIT) {
        throw Object.assign(new Error("Upload storage is full. Please remove unused files or try a smaller upload."), { code: "UPLOAD_QUOTA" });
      }
      return tx.upload.create({ data: { ...record, objectKey } });
    });
    try {
      await putObject(objectKey, bytes, record.mimeType);
      return await db.upload.update({ where: { id: reserved.id }, data: { objectReadyAt: new Date() } });
    } catch (error) {
      // Retain the reservation if deletion fails so the maintenance pass can retry.
      try {
        await deleteObject(objectKey);
        await db.upload.deleteMany({ where: { id: reserved.id } });
      } catch (cleanupError) {
        console.error("Object upload cleanup deferred", cleanupError.message);
      }
      throw error;
    }
  }
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(78192346)`;
    const usage = await tx.upload.aggregate({ where: { data: { not: null } }, _sum: { size: true } });
    if ((usage._sum.size ?? 0) + bytes.length > DATABASE_UPLOAD_LIMIT) {
      throw Object.assign(new Error("Upload storage is full. Please remove unused files or try a smaller upload."), { code: "UPLOAD_QUOTA" });
    }
    return tx.upload.create({ data: { ...record, data: bytes } });
  });
}

// Legacy database attachments remain readable after choosing object storage.
// Object reads use the database's verified MIME type and expected byte length.
export async function durableUpload(filename, db = prisma) {
  if (!storedFilename("/uploads/" + filename)) return null;
  const row = await db.upload.findUnique({
    where: { filename },
    select: { data: true, objectKey: true, objectReadyAt: true, mimeType: true, size: true },
  });
  if (!row) return null;
  if (row.data) return { data: Buffer.from(row.data), mimeType: row.mimeType };
  if (!row.objectKey || !row.objectReadyAt) return null;
  const data = await readObject(row.objectKey, row.size);
  return data ? { data, mimeType: row.mimeType } : null;
}

// /uploads is private. A requester may see a file when they uploaded it
// (preview before send), when it is an avatar (directory-wide), or when it
// belongs to a conversation they are an active member of. Membership is
// checked at request time, so leaving/kicking revokes access immediately.
export async function canAccessUpload(userId, filename, db = prisma) {
  if (typeof filename !== "string" || !filename || filename.includes("..")) return false;
  const url = `/uploads/${filename}`;
  const [upload, attachment, avatar, channel] = await Promise.all([
    db.upload.findUnique({ where: { filename }, select: { uploaderId: true } }),
    db.attachment.findFirst({
      where: { url, message: { isDeleted: false, channel: { members: { some: { userId, hiddenAt: null } } } } },
      select: { id: true },
    }),
    db.user.findFirst({ where: { avatarUrl: url }, select: { id: true } }),
    db.channel.findFirst({ where: { imageUrl: url, members: { some: { userId, hiddenAt: null } } }, select: { id: true } }),
  ]);
  if (upload?.uploaderId === userId) return true;
  if (avatar) return true;
  return !!(attachment || channel);
}

// Setting an avatar/room image points a PUBLIC-ish row at a file. Without an
// ownership check someone who merely knows a private filename could turn it
// into their avatar and expose it to every signed-in user.
export async function ownsUpload(userId, filename, db = prisma) {
  if (typeof filename !== "string" || !filename || filename.includes("..")) return false;
  const upload = await db.upload.findUnique({ where: { filename }, select: { uploaderId: true } });
  return !!upload && upload.uploaderId === userId;
}

export function isImage(mimeType) {
  return typeof mimeType === "string" && mimeType.startsWith("image/");
}

// Delete the stored file behind an attachment URL (best-effort — used when
// a message is soft-deleted, so the bytes don't outlive the message).
export async function removeUploadFile(url, db = prisma) {
  // NOTE: "/uploads/".length is 9 — the old `slice(10)` dropped the first
  // character of the filename, so deleted messages/channels never removed
  // their bytes (they lingered until the next boot sweep).
  const filename =
    typeof url === "string" && url.startsWith("/uploads/")
      ? path.basename(url.slice("/uploads/".length))
      : null;
  if (!filename) return;
  const [attachment, avatar, channel] = await Promise.all([
    db.attachment.findFirst({ where: { url, message: { isDeleted: false } }, select: { id: true } }),
    db.user.findFirst({ where: { avatarUrl: url }, select: { id: true } }),
    db.channel.findFirst({ where: { imageUrl: url }, select: { id: true } }),
  ]);
  if (attachment || avatar || channel) return false;
  const record = await db.upload.findUnique({ where: { filename }, select: { objectKey: true } });
  if (record?.objectKey) await deleteObject(record.objectKey);
  try {
    fs.unlinkSync(path.join(UPLOAD_DIR, filename));
  } catch {}
  // best-effort metadata cleanup (the file is already gone; a stale row just
  // means the sweep has one more candidate to ignore)
  await db.upload.deleteMany({ where: { filename } });
  return true;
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

  const [attRows, avatarRows, channelRows, uploadRows, durableRows] = await Promise.all([
    prisma.attachment.findMany({ where: { message: { isDeleted: false } }, select: { url: true } }),
    prisma.user.findMany({ where: { avatarUrl: { not: null } }, select: { id: true, avatarUrl: true } }),
    prisma.channel.findMany({ where: { imageUrl: { not: null } }, select: { id: true, imageUrl: true } }),
    prisma.upload.findMany({
      select: { id: true, filename: true, createdAt: true, objectKey: true, objectReadyAt: true },
    }),
    prisma.upload.findMany({ where: durableReady, select: { filename: true } }),
  ]);
  const persisted = new Set(
    [...attRows.map((r) => r.url), ...avatarRows.map((r) => r.avatarUrl), ...channelRows.map((r) => r.imageUrl)]
      .filter((u) => typeof u === "string" && u.startsWith("/uploads/"))
      .map((u) => path.basename(u))
  );
  // A freshly uploaded file has an Upload row but no message/avatar/room yet
  // (the client is still showing the preview). Keep those for 24h; after that
  // the preview was abandoned, so drop the row and let the file sweep go.
  const staleCutoff = Date.now() - 24 * 60 * 60 * 1000;
  const stale = uploadRows.filter(
    (u) => !persisted.has(u.filename) && new Date(u.createdAt).getTime() < staleCutoff
  );
  const staleIds = new Set();
  let removed = 0;
  for (const upload of stale) {
    try {
      if (await removeUploadFile("/uploads/" + upload.filename, prisma)) {
        staleIds.add(upload.id);
        removed++;
      }
    } catch (error) {
      console.error("Upload cleanup deferred", error.message);
    }
  }
  const referenced = new Set([
    ...persisted,
    ...uploadRows.filter((u) => !staleIds.has(u.id)).map((u) => u.filename),
  ]);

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
  const durableFiles = new Set(durableRows.map((row) => row.filename));
  for (const o of orphans) {
    const filename = path.basename(o.url);
    if (!filename) continue;
    try {
      if (durableFiles.has(filename)) continue;
      if (DURABLE_UPLOADS) throw new Error("Missing stored bytes");
      await fsp.stat(path.join(UPLOAD_DIR, filename));
    } catch {
      await o.clear().catch(() => {});
      repaired++;
    }
  }

  if (files.length === 0) return { removed, repaired };

  const cutoff = Date.now() - minAgeMs;
  for (const f of files) {
    if (f === ".gitkeep" || (referenced.has(f) && !durableFiles.has(f))) continue;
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
