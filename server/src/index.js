import "dotenv/config";
import express from "express";
import http from "http";
import cors from "cors";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import { Server } from "socket.io";
import { prisma } from "./prisma.js";
import { verifyToken } from "./middleware/auth.js";
import authRoutes from "./routes/auth.js";
import channelRoutes from "./routes/channels.js";
import messageRoutes from "./routes/messages.js";
import userBlockRoutes from "./routes/blocks.js";
import adminRoutes from "./routes/admin.js";
import uploadRoutes from "./routes/uploads.js";
import { UPLOAD_DIR, sweepOrphanUploads } from "./uploads.js";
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

app.get("/api/health", (_req, res) => res.json({ ok: true, time: new Date().toISOString() }));
app.use("/api/auth", authRoutes);
app.use("/api/channels", channelRoutes);
app.use("/api/messages", messageRoutes);
app.use("/api/users", userBlockRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/uploads", uploadRoutes);
// user-uploaded files are private: only a logged-in user may fetch them.
// <img>/<a> tags can't send headers, so the client appends the JWT as a
// short-lived-ish `?t=` query param (see api.assetUrl in the client).
function uploadsAuth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : req.query.t;
  if (!token) return res.status(401).json({ error: "Missing token" });
  try {
    req.user = verifyToken(token);
    next();
  } catch {
    return res.status(401).json({ error: "Invalid token" });
  }
}
app.use("/uploads", uploadsAuth, express.static(UPLOAD_DIR, { maxAge: "7d", dotfiles: "ignore" }));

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
  let general = await prisma.channel.findFirst({ where: { name: "general", isGroup: true } });
  if (!general) {
    general = await prisma.channel.create({ data: { name: "general", isGroup: true } });
    console.log("Seeded #general channel.");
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
