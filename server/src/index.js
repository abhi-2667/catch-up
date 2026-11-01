import "dotenv/config";
// Express 4 does not forward rejected promises from async route handlers to
// the error middleware. This patches the router layer so a DB error becomes a
// clean 500 instead of an unhandled rejection that kills the process.
import "express-async-errors";
import express from "express";
import http from "http";
import cors from "cors";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import { Server } from "socket.io";
import path from "path";
import { prisma } from "./prisma.js";
import { verifyTokenWithSession, readAuthToken } from "./middleware/auth.js";
import authRoutes from "./routes/auth.js";
import channelRoutes from "./routes/channels.js";
import messageRoutes from "./routes/messages.js";
import userBlockRoutes from "./routes/blocks.js";
import socialRoutes from "./routes/social.js";
import adminRoutes from "./routes/admin.js";
import uploadRoutes from "./routes/uploads.js";
import pushRoutes from "./routes/push.js";
import { UPLOAD_DIR, sweepOrphanUploads, canAccessUpload } from "./uploads.js";
import { registerSocketHandlers } from "./sockets/index.js";
import { backfillReceipts, grantHistoryReceipts, repairFalseSeen } from "./receipts.js";

const PORT = Number(process.env.PORT) || 5000;
const CLIENT_URL = process.env.CLIENT_URL || "http://localhost:5173";

const app = express();

// security headers. CORP must allow cross-origin: the Vite dev server
// (:5173) loads /uploads images from :5000, and helmet's default
// "same-origin" policy would block them.
app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
app.use(cors({ origin: CLIENT_URL, credentials: true }));
app.use(express.json({ limit: "1mb" }));

// brute-force / spam guards (per-IP; generous enough for real use)
const authLimiter = rateLimit({
  windowMs: 60_000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many attempts — try again in a minute." },
});
const apiLimiter = rateLimit({
  windowMs: 60_000,
  limit: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many requests — slow down." },
});
app.use("/api/", apiLimiter);
app.use("/api/auth/login", authLimiter);
app.use("/api/auth/signup", authLimiter);
// sensitive session actions that verify a password / second factor
app.use("/api/auth/password", authLimiter);
app.use("/api/auth/2fa", authLimiter);

app.get("/api/health", async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ ok: true, time: new Date().toISOString() });
  } catch {
    res.status(503).json({ ok: false, error: "Database unavailable." });
  }
});
app.use("/api/auth", authRoutes);
app.use("/api/channels", channelRoutes);
app.use("/api/messages", messageRoutes);
app.use("/api/users", userBlockRoutes);
app.use("/api/users", socialRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/uploads", uploadRoutes);
app.use("/api/push", pushRoutes);
// user-uploaded files are private: only a logged-in user may fetch them.
// <img>/<a> tags can't send headers, so auth rides on an httpOnly cookie
// (path-scoped to /uploads) set at login — never in the URL, where a `?t=`
// token would leak into server logs, history and Referer headers. A Bearer
// header is still accepted for non-browser callers.
async function uploadsAuth(req, res, next) {
  const { token } = readAuthToken(req);
  if (!token) return res.status(401).json({ error: "Missing token" });
  try {
    // session-aware: a revoked device can't keep pulling private files
    req.user = await verifyTokenWithSession(token);
    next();
  } catch {
    return res.status(401).json({ error: "Invalid token" });
  }
}
// Per-file authorization: a valid login is not enough. The file must belong
// to the requester (just uploaded), be an avatar, or live in a conversation
// they are still an active member of. Guessing another channel's filename
// now returns 404 instead of the bytes.
async function uploadsAccess(req, res, next) {
  let filename;
  try {
    filename = path.basename(decodeURIComponent(req.path));
  } catch {
    return res.status(400).json({ error: "Bad path." });
  }
  try {
    if (await canAccessUpload(req.user.id, filename)) return next();
  } catch (e) {
    console.error("upload access check failed", e);
  }
  return res.status(404).json({ error: "Not found." });
}
app.use(
  "/uploads",
  uploadsAuth,
  uploadsAccess,
  express.static(UPLOAD_DIR, {
    dotfiles: "ignore",
    // ACL is checked on every request; don't let a shared browser cache keep
    // serving a file after the viewer is kicked from the channel.
    setHeaders: (res) => res.setHeader("Cache-Control", "private, no-store"),
  })
);

// Unknown API routes should answer JSON (the client always parses JSON, and
// an HTML 404 used to surface as "Request failed (404)" with no context).
app.use("/api", (_req, res) => res.status(404).json({ error: "Not found." }));

// Central error handler: body-parser failures (malformed JSON / oversized
// bodies) become clean 4xx responses instead of Express's HTML error page.
// Route-level handlers still catch their own errors; this is the backstop.
app.use((err, _req, res, next) => {
  if (res.headersSent) return next(err);
  if (err?.type === "entity.parse.failed") {
    return res.status(400).json({ error: "Malformed JSON body." });
  }
  if (err?.type === "entity.too.large") {
    return res.status(413).json({ error: "Request body too large." });
  }
  console.error("unhandled request error", err);
  res.status(500).json({ error: "Something went wrong." });
});

// every group needs at least one admin: promote the longest-standing
// account where none exists yet (covers groups created before roles)
async function ensureGroupAdmins() {
  try {
    const groups = await prisma.channel.findMany({
      where: { isGroup: true },
      include: { members: { include: { user: { select: { id: true, createdAt: true } } } } },
    });
    for (const g of groups) {
      if (g.members.length === 0) continue;
      if (g.members.some((m) => m.role === "ADMIN")) continue;
      const oldest = [...g.members].sort((a, b) => new Date(a.user.createdAt) - new Date(b.user.createdAt))[0];
      await prisma.channelMember.update({ where: { id: oldest.id }, data: { role: "ADMIN" } });
      console.log(`Made ${oldest.user.id} admin of #${g.name}.`);
    }
  } catch (e) {
    console.error("admin backfill failed", e);
  }
}

// server-wide moderation: promote the longest-standing account when no
// server admin exists (same convention as group admins)
async function ensureServerAdmin() {
  try {
    const anyAdmin = await prisma.user.findFirst({ where: { isAdmin: true }, select: { id: true } });
    if (anyAdmin) return;
    const oldest = await prisma.user.findFirst({
      orderBy: { createdAt: "asc" },
      select: { id: true, username: true },
    });
    if (!oldest) return;
    await prisma.user.update({ where: { id: oldest.id }, data: { isAdmin: true } });
    console.log(`Made ${oldest.username} the server admin.`);
  } catch (e) {
    console.error("server admin backfill failed", e);
  }
}

async function ensureSeed() {
  // Prefer the existing public room by FLAG, not by name: any member can
  // rename a group, and a later private group named "general" must never be
  // promoted to the public room.
  let general = await prisma.channel.findFirst({
    where: { isGroup: true, isPublic: true },
    orderBy: { createdAt: "asc" },
  });
  if (!general) {
    // one-time migration from the pre-flag seed, or a fresh database
    general = await prisma.channel.findFirst({
      where: { name: "general", isGroup: true },
      orderBy: { createdAt: "asc" },
    });
    if (!general) {
      general = await prisma.channel.create({ data: { name: "general", isGroup: true, isPublic: true } });
      console.log("Seeded #general channel.");
    } else {
      general = await prisma.channel.update({ where: { id: general.id }, data: { isPublic: true } });
    }
  }
  // make sure every user is a member of #general (covers users created before auto-join)
  try {
    const users = await prisma.user.findMany({ select: { id: true } });
    const joined = [];
    for (const u of users) {
      const exists = await prisma.channelMember.findUnique({
        where: { userId_channelId: { userId: u.id, channelId: general.id } },
      });
      if (!exists) {
        await prisma.channelMember.create({ data: { userId: u.id, channelId: general.id } });
        joined.push(u.id);
      }
    }
    if (joined.length > 0) await grantHistoryReceipts(general.id, joined);
  } catch (e) {
    console.error("general backfill failed", e);
  }
}

// Receipt healing (legacy-flag backfill + false-Seen repair) scans whole
// tables — run it once per database, not on every server start.
async function runReceiptMaintenanceOnce() {
  const KEY = "receipt-maintenance-v1";
  const done = await prisma.bootFlag.findUnique({ where: { key: KEY } });
  if (done) return;
  const receipts = await backfillReceipts();
  if (receipts > 0) console.log(`Backfilled ${receipts} read receipt(s) from legacy flags.`);
  const repaired = await repairFalseSeen();
  if (repaired > 0) console.log(`Repaired ${repaired} over-claimed Seen flag(s).`);
  await prisma.bootFlag.upsert({ where: { key: KEY }, create: { key: KEY }, update: {} });
}

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: CLIENT_URL, methods: ["GET", "POST"], credentials: true },
  // detect dead tabs faster so "Active now" doesn't linger (~30s vs ~60s+ default)
  pingInterval: 15000,
  pingTimeout: 15000,
});
registerSocketHandlers(io);
app.set("io", io);

server.listen(PORT, async () => {
  try {
    // clear ghost ONLINE rows left by a previous crash/restart (disconnect
    // handlers never ran for them, so they'd show "Active now" forever)
    const stale = await prisma.user.updateMany({
      where: { status: "ONLINE" },
      data: { status: "OFFLINE", lastSeen: new Date() },
    });
    if (stale.count > 0) console.log(`Reset ${stale.count} ghost ONLINE user(s) to OFFLINE.`);
    await runReceiptMaintenanceOnce();
    try {
      const { removed, repaired } = await sweepOrphanUploads(prisma);
      if (removed || repaired) {
        console.log(`Upload maintenance: removed ${removed} orphaned file(s), cleared ${repaired} avatar(s) missing their file.`);
      }
    } catch (e) {
      console.error("upload sweep failed", e);
    }
    await ensureSeed();
    await ensureGroupAdmins();
    await ensureServerAdmin();
  } catch (e) {
    console.error("seed failed", e);
  }
  console.log(`API + Socket.io listening on http://localhost:${PORT}`);
});

// Graceful shutdown: stop accepting connections, close live sockets, let the
// HTTP server drain, then disconnect Prisma. Without this a deploy leaves
// SQLite mid-write / sockets hanging until the process is killed.
let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} received — shutting down.`);
  const force = setTimeout(() => process.exit(1), 10_000);
  force.unref?.();
  try {
    io.close();
    // io.close() normally closes the attached HTTP server too; only call
    // server.close() if it is still listening.
    if (server.listening) {
      await new Promise((resolve) => server.close(resolve));
    }
    await prisma.$disconnect();
  } catch (e) {
    console.error("shutdown failed", e);
  }
  process.exit(0);
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
