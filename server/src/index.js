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
import followUpRoutes from "./routes/followUps.js";
import authRoutes from "./routes/auth.js";
import channelRoutes from "./routes/channels.js";
import messageRoutes from "./routes/messages.js";
import userBlockRoutes from "./routes/blocks.js";
import socialRoutes from "./routes/social.js";
import adminRoutes from "./routes/admin.js";
import digestRoutes from "./routes/digest.js";
import uploadRoutes from "./routes/uploads.js";
import pushRoutes from "./routes/push.js";
import { UPLOAD_DIR, DURABLE_UPLOADS, UPLOAD_STORAGE_MODE, durableUpload, sweepOrphanUploads, canAccessUpload } from "./uploads.js";
import { registerSocketHandlers } from "./sockets/index.js";
import { backfillReceipts, repairFalseSeen } from "./receipts.js";
import { startReminderDelivery } from "./reminders.js";
import { requireVerifiedEmail } from "./accountEmail.js";

const PORT = Number(process.env.PORT ?? 5000);
const origin = new URL(process.env.CLIENT_URL || "http://localhost:5173");
const CLIENT_URL = origin.origin;

if (process.env.NODE_ENV === "production") {
  if (!process.env.CLIENT_URL || origin.protocol !== "https:" || origin.pathname !== "/" ||
      origin.search || origin.hash || origin.username || origin.password) {
    throw new Error("CLIENT_URL must be the public HTTPS origin in production.");
  }
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required in production.");
  if ((process.env.JWT_SECRET ?? "").length < 32) throw new Error("JWT_SECRET must be at least 32 characters in production.");
}

const app = express();
if (process.env.TRUST_PROXY?.trim()) app.set("trust proxy", process.env.TRUST_PROXY.trim());

// security headers. CORP must allow cross-origin: the Vite dev server
// (:5173) loads /uploads images from :5000, and helmet's default
// "same-origin" policy would block them.
app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
app.use(cors({ origin: CLIENT_URL, credentials: true }));
app.use(express.json({ limit: "1mb" }));

// Structured request log for API/uploads traffic (never logs query strings,
// headers, or bodies, so tokens and message content stay out of logs).
// Disable with LOG_REQUESTS=0 in noisy local environments.
if (process.env.NODE_ENV !== "test" && process.env.LOG_REQUESTS !== "0") {
  app.use((req, res, next) => {
    if (!req.path.startsWith("/api") && !req.path.startsWith("/uploads")) return next();
    const started = process.hrtime.bigint();
    res.on("finish", () => {
      const ms = Number(process.hrtime.bigint() - started) / 1e6;
      process.stdout.write(JSON.stringify({
        level: "info",
        msg: "request",
        method: req.method,
        path: req.originalUrl.split("?")[0],
        status: res.statusCode,
        ms: Math.round(ms),
      }) + "\n");
    });
    next();
  });
}

// brute-force / spam guards (per-IP; generous enough for real use)
const authLimiter = rateLimit({
  windowMs: 60_000,
  limit: process.env.NODE_ENV === "test" ? 100 : 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many attempts — try again in a minute." },
});
const apiLimiter = rateLimit({
  windowMs: 60_000,
  limit: process.env.NODE_ENV === "test" ? 1000 : 300,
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
const accountLinkLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many account link requests. Try again later." },
});
for (const path of ["verification-email", "verify-email", "forgot-password", "reset-password"]) {
  app.use("/api/auth/" + path, accountLinkLimiter);
}

app.get("/api/health", async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ ok: true, time: new Date().toISOString(), uploadStorage: UPLOAD_STORAGE_MODE });
  } catch {
    res.status(503).json({ ok: false, error: "Database unavailable." });
  }
});
app.use("/api/auth", authRoutes);
app.use("/api/follow-ups", followUpRoutes);
app.use("/api/channels", channelRoutes);
app.use("/api/messages", messageRoutes);
app.use("/api/users", userBlockRoutes);
app.use("/api/users", socialRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/digest", digestRoutes);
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
  async (req, res, next) => {
    const filename = path.basename(decodeURIComponent(req.path));
    try {
      const file = await durableUpload(filename);
      if (!file) return DURABLE_UPLOADS ? res.sendStatus(404) : next();
      res.setHeader("Cache-Control", "private, no-store");
      res.type(file.mimeType).send(file.data);
    } catch (error) {
      if (error.code === "UPLOAD_STORAGE_UNAVAILABLE") return res.status(503).json({ error: error.message });
      throw error;
    }
  },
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
app.use("/uploads", (_req, res) => res.sendStatus(404));

if (process.env.CLIENT_DIST_DIR) {
  const dist = path.resolve(process.env.CLIENT_DIST_DIR);
  app.use(express.static(dist));
  app.get("*", (req, res, next) => {
    if (path.extname(req.path) || !req.accepts("html")) return next();
    res.sendFile(path.join(dist, "index.html"), {
      headers: { "Cache-Control": "no-cache" },
    });
  });
}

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
  console.error("unhandled request error", {
    method: _req.method,
    path: _req.originalUrl?.split("?")[0],
    message: err?.message,
    stack: err?.stack,
  });
  res.status(500).json({ error: "Something went wrong." });
});

// every group needs at least one admin: promote the longest-standing
// account where none exists yet (covers groups created before roles)
async function ensureGroupAdmins() {
  try {
    const groups = await prisma.channel.findMany({
      where: { isGroup: true, isPublic: false },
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

// Bootstrap server-wide moderation only for an explicitly chosen account.
async function ensureServerAdmin() {
  const email = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase();
  if (!email || await prisma.user.count({ where: { isAdmin: true } })) return;
  const { count } = await prisma.user.updateMany({
    where: { email, ...(requireVerifiedEmail && { emailVerifiedAt: { not: null } }) },
    data: { isAdmin: true },
  });
  if (count) console.log("Configured server admin.");
  else console.warn("Bootstrap admin account is missing or still needs email verification.");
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
  allowRequest: (req, done) => done(null, !req.headers.origin || req.headers.origin === CLIENT_URL),
  // detect dead tabs faster so "Active now" doesn't linger (~30s vs ~60s+ default)
  pingInterval: 15000,
  pingTimeout: 15000,
});
registerSocketHandlers(io);
app.set("io", io);

async function start() {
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
    await ensureGroupAdmins();
    await ensureServerAdmin();
  } catch (e) {
    console.error("Startup failed", e);
    await prisma.$disconnect();
    process.exit(1);
  }
  server.listen({ port: PORT, host: process.env.HOST }, () => {
    console.log(`API + Socket.io listening on http://localhost:${server.address()?.port}`);
  });
}
await start();
const stopReminders = startReminderDelivery();

// Graceful shutdown: stop accepting connections, close live sockets, let the
// HTTP server drain, then disconnect Prisma. Without this a deploy leaves
// sockets hanging until the process is killed.
let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  stopReminders();
  console.log(`${signal} received — shutting down.`);
  const force = setTimeout(() => process.exit(1), 10_000);
  force.unref?.();
  try {
    await io.close();
    await prisma.$disconnect();
  } catch (e) {
    console.error("shutdown failed", e);
  }
  process.exit(0);
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
