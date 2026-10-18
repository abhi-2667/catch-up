import { Router } from "express";
import { prisma } from "../prisma.js";
import { authMiddleware } from "../middleware/auth.js";
import { markChannelRead } from "../receipts.js";
import { deliverToChannel } from "../fanout.js";
import { removeUploadFile } from "../uploads.js";

const router = Router();
router.use(authMiddleware);

const messageInclude = {
  sender: { select: { id: true, username: true, avatarUrl: true } },
  reactions: { include: { user: { select: { id: true, username: true } } } },
  attachment: true,
  pinner: { select: { id: true, username: true, avatarUrl: true } },
  // quote-reply: the quoted message travels with the reply
  replyTo: {
    select: {
      id: true,
      content: true,
      senderId: true,
      createdAt: true,
      isDeleted: true,
      sender: { select: { id: true, username: true } },
    },
  },
};

function getIo(req) {
  try {
    return req.app.get("io");
  } catch {
    return null;
  }
}

async function ensureMember(userId, channelId) {
  const m = await prisma.channelMember.findUnique({
    where: { userId_channelId: { userId, channelId } },
  });
  return !!m;
}

// Moderation rights over someone else's message: server admins anywhere,
// group admins inside their own groups (membership role implies membership).
async function canModerate(meId, message) {
  const me = await prisma.user.findUnique({ where: { id: meId }, select: { isAdmin: true } });
  if (me?.isAdmin) return true;
  const ch = await prisma.channel.findUnique({ where: { id: message.channelId }, select: { isGroup: true } });
  if (!ch?.isGroup) return false;
  const mine = await prisma.channelMember.findUnique({
    where: { userId_channelId: { userId: meId, channelId: message.channelId } },
    select: { role: true },
  });
  return mine?.role === "ADMIN";
}

// Who may pin in a message's room: either side of a DM (they're equals),
// admins in groups (group admin or server admin — same rule as moderation).
async function canPin(meId, message) {
  const ch = await prisma.channel.findUnique({ where: { id: message.channelId }, select: { isGroup: true } });
  if (!ch?.isGroup) return ensureMember(meId, message.channelId);
  return canModerate(meId, message);
}

// GET /api/messages/info/:messageId — WhatsApp-style message info:
// who has read it vs who it is only delivered to. (Defined before
// /:channelId so "info" isn't mistaken for a channel id.)
router.get("/info/:messageId", async (req, res) => {
  const meId = req.user.id;
  const { messageId } = req.params;
  const message = await prisma.message.findUnique({
    where: { id: messageId },
    include: {
      sender: { select: { id: true, username: true, avatarUrl: true } },
      receipts: {
        include: { user: { select: { id: true, username: true } } },
        orderBy: { readAt: "asc" },
      },
    },
  });
  if (!message) return res.status(404).json({ error: "Message not found." });
  if (!(await ensureMember(meId, message.channelId))) return res.status(403).json({ error: "Not a member." });
  const members = await prisma.channelMember.findMany({
    where: { channelId: message.channelId },
    include: { user: { select: { id: true, username: true, status: true } } },
  });
  const readIds = new Set(message.receipts.map((r) => r.userId));
  const readBy = message.receipts.map((r) => ({
    userId: r.userId,
    username: r.user?.username ?? "Unknown",
    readAt: r.readAt,
  }));
  const deliveredTo = members
    .filter((m) => m.userId !== message.senderId && !readIds.has(m.userId))
    .map((m) => ({ userId: m.userId, username: m.user.username }));
  res.json({
    info: {
      messageId: message.id,
      channelId: message.channelId,
      sender: message.sender,
      createdAt: message.createdAt,
      readBy,
      deliveredTo,
    },
  });
});

// GET /api/messages/search?q=…&channelId=… — server-side message search
// across the conversations I belong to (optionally narrowed to one channel).
// (Defined before /:channelId so "search" isn't mistaken for a channel id.)
router.get("/search", async (req, res) => {
  const meId = req.user.id;
  const q = String(req.query.q ?? "").trim().slice(0, 100);
  if (!q) return res.json({ results: [], hasMore: false });
  const limit = Math.min(Math.max(Number(req.query.limit) || 30, 1), 50);
  const channelId = typeof req.query.channelId === "string" && req.query.channelId ? req.query.channelId : null;
  const memberships = await prisma.channelMember.findMany({ where: { userId: meId }, select: { channelId: true } });
  const myIds = memberships.map((m) => m.channelId);
  if (channelId) {
    if (!myIds.includes(channelId)) return res.status(403).json({ error: "Not a member." });
  } else if (myIds.length === 0) {
    return res.json({ results: [], hasMore: false });
  }
  const rows = await prisma.message.findMany({
    where: {
      // SQLite's LIKE is case-insensitive for ASCII; if you switch the
      // provider to PostgreSQL add `mode: "insensitive"` here.
      content: { contains: q },
      isDeleted: false,
      channelId: channelId ?? { in: myIds },
    },
    orderBy: { createdAt: "desc" },
    take: limit + 1,
    include: { sender: { select: { id: true, username: true, avatarUrl: true } } },
  });
  const hasMore = rows.length > limit;
  res.json({ results: rows.slice(0, limit), hasMore });
});

// GET /api/messages/:channelId?limit=50&before=<ISO>&around=<messageId>
// Returns the newest page by default (oldest-first for rendering); `before`
// pages further back in history; `around` loads a window centered on one
// message (used when jumping to a search result).
router.get("/:channelId", async (req, res) => {
  const meId = req.user.id;
  const { channelId } = req.params;
  const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 100);
  if (!(await ensureMember(meId, channelId))) return res.status(403).json({ error: "Not a member." });
  const { before, beforeId, around } = req.query;

  if (around) {
    const target = await prisma.message.findUnique({ where: { id: String(around) }, include: messageInclude });
    if (!target || target.channelId !== channelId) return res.status(404).json({ error: "Message not found." });
    // window of exactly `limit` messages centered on the target. Bounds are
    // (createdAt, id) tuples, not bare timestamps — messages sharing the
    // target's millisecond belong in the window and must not be skipped by a
    // strict `lt`/`gt` timestamp comparison. (SQLite compares UUIDs as text;
    // we only need SOME total order inside a shared millisecond.)
    const half = Math.floor((limit - 1) / 2);
    const newerTake = limit - 1 - half;
    const [older, newer] = await Promise.all([
      half > 0
        ? prisma.message.findMany({
            where: {
              channelId,
              OR: [
                { createdAt: { lt: target.createdAt } },
                { createdAt: target.createdAt, id: { lt: target.id } },
              ],
            },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            take: half,
            include: messageInclude,
          })
        : Promise.resolve([]),
      newerTake > 0
        ? prisma.message.findMany({
            where: {
              channelId,
              OR: [
                { createdAt: { gt: target.createdAt } },
                { createdAt: target.createdAt, id: { gt: target.id } },
              ],
            },
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            take: newerTake,
            include: messageInclude,
          })
        : Promise.resolve([]),
    ]);
    return res.json({
      messages: [...older.reverse(), target, ...newer],
      hasMore: older.length === half,
      hasMoreAfter: newer.length === newerTake,
      anchorId: target.id,
    });
  }

  const where = { channelId };
  if (before) {
    const d = new Date(before);
    if (isNaN(d.getTime())) return res.status(400).json({ error: "Invalid before cursor." });
    // tuple cursor: strictly older than (before, beforeId) in total order.
    // Without beforeId we fall back to a plain timestamp bound.
    where.OR = beforeId
      ? [{ createdAt: { lt: d } }, { createdAt: d, id: { lt: String(beforeId) } }]
      : [{ createdAt: { lt: d } }];
  }
  // fetch one extra row to know whether older history remains
  const rows = await prisma.message.findMany({
    where,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit + 1,
    include: messageInclude,
  });
  const hasMore = rows.length > limit;
  // newest N, returned oldest-first for rendering
  res.json({ messages: rows.slice(0, limit).reverse(), hasMore });
});

// POST /api/messages/read-all — clear every unread badge in one call
// (must stay above /:channelId routes so "read-all" isn't a channel id)
router.post("/read-all", async (req, res) => {
  const meId = req.user.id;
  const rows = await prisma.channelMember.findMany({ where: { userId: meId }, select: { channelId: true } });
  const io = getIo(req);
  const readAt = new Date().toISOString();
  for (const r of rows) {
    const fullyRead = await markChannelRead(r.channelId, meId);
    if (fullyRead.length > 0 && io) {
      await deliverToChannel(io, r.channelId, "messages_read", {
        channelId: r.channelId,
        readerId: meId,
        readAt,
        messageIds: fullyRead,
      });
    }
  }
  res.json({ ok: true });
});

// POST /api/messages/:channelId/read — record my per-user receipts; the
// sender sees Seen only once EVERYONE has read (see receipts.js)
router.post("/:channelId/read", async (req, res) => {
  const meId = req.user.id;
  const { channelId } = req.params;
  if (!(await ensureMember(meId, channelId))) return res.status(403).json({ error: "Not a member." });
  const fullyRead = await markChannelRead(channelId, meId);
  const payload = { channelId, readerId: meId, readAt: new Date().toISOString(), messageIds: fullyRead };
  await deliverToChannel(getIo(req), channelId, "messages_read", payload);
  res.json({ ok: true, read: fullyRead.length });
});

// GET /api/messages/:channelId/pins — the room's pinned messages, newest
// pin first. Members only (viewing pins needs no admin); the panel jumps
// to a message when one is clicked.
router.get("/:channelId/pins", async (req, res) => {
  const meId = req.user.id;
  const { channelId } = req.params;
  if (!(await ensureMember(meId, channelId))) return res.status(403).json({ error: "Not a member." });
  const pins = await prisma.message.findMany({
    where: { channelId, pinnedAt: { not: null } },
    orderBy: { pinnedAt: "desc" },
    include: messageInclude,
  });
  res.json({ pins });
});

// PUT /api/messages/:messageId — edit own message (caption may be emptied
// only when the message carries an attachment)
router.put("/:messageId", async (req, res) => {
  const meId = req.user.id;
  const { messageId } = req.params;
  const content = (req.body?.content ?? "").trim();
  if (content.length > 2000) return res.status(400).json({ error: "Message too long (max 2000)." });
  const existing = await prisma.message.findUnique({ where: { id: messageId }, include: { attachment: true } });
  if (!existing) return res.status(404).json({ error: "Message not found." });
  if (existing.senderId !== meId) return res.status(403).json({ error: "You can only edit your own messages." });
  if (existing.isDeleted) return res.status(400).json({ error: "Cannot edit a deleted message." });
  if (!content && !existing.attachment) return res.status(400).json({ error: "Content required." });
  if (!(await ensureMember(meId, existing.channelId))) return res.status(403).json({ error: "Not a member." });
  const updated = await prisma.message.update({
    where: { id: messageId },
    data: { content, isEdited: true, updatedAt: new Date() },
    include: messageInclude,
  });
  await deliverToChannel(getIo(req), updated.channelId, "message_updated", updated);
  res.json({ message: updated });
});

// DELETE /api/messages/:messageId — own message, or any message when
// moderating (server admin, or group admin in that group)
router.delete("/:messageId", async (req, res) => {
  const meId = req.user.id;
  const { messageId } = req.params;
  const existing = await prisma.message.findUnique({ where: { id: messageId }, include: { attachment: true } });
  if (!existing) return res.status(404).json({ error: "Message not found." });
  const isSender = existing.senderId === meId;
  if (!isSender && !(await canModerate(meId, existing))) {
    return res.status(403).json({ error: "You can only delete your own messages." });
  }
  if (isSender && !(await ensureMember(meId, existing.channelId))) {
    return res.status(403).json({ error: "Not a member." });
  }
  const updated = await prisma.message.update({
    where: { id: messageId },
    data: { isDeleted: true, content: "", updatedAt: new Date(), pinnedAt: null, pinnedById: null },
    include: messageInclude,
  });
  // the bytes shouldn't outlive the message
  if (existing.attachment) removeUploadFile(existing.attachment.url);
  const payload = { id: updated.id, channelId: updated.channelId, message: updated };
  await deliverToChannel(getIo(req), updated.channelId, "message_deleted", payload);
  // a deleted message can't stay in the pins panel — retell the count so
  // the sidebar glyph and open panels agree
  if (existing.pinnedAt) {
    const pins = await prisma.message.count({ where: { channelId: existing.channelId, pinnedAt: { not: null } } });
    await deliverToChannel(getIo(req), existing.channelId, "message:pin", {
      channelId: existing.channelId,
      messageId,
      pinned: false,
      message: updated,
      pins,
    });
  }
  res.json({ message: updated });
});

// POST /api/messages/:messageId/pin — pin/unpin { pinned } (default true).
// Every member gets the `message:pin` fan-out — carrying the new room pin
// count — so bubble chips, the pins panel and the sidebar glyph all update
// from one event without refetch races.
router.post("/:messageId/pin", async (req, res) => {
  const meId = req.user.id;
  const { messageId } = req.params;
  const pinned = req.body?.pinned !== false;
  const message = await prisma.message.findUnique({
    where: { id: messageId },
    select: { id: true, channelId: true, isDeleted: true },
  });
  if (!message || message.isDeleted) return res.status(404).json({ error: "Message not found." });
  if (!(await canPin(meId, message))) return res.status(403).json({ error: "You can't pin here." });
  const updated = await prisma.message.update({
    where: { id: messageId },
    data: pinned ? { pinnedAt: new Date(), pinnedById: meId } : { pinnedAt: null, pinnedById: null },
    include: messageInclude,
  });
  const pins = await prisma.message.count({ where: { channelId: message.channelId, pinnedAt: { not: null } } });
  const payload = { channelId: message.channelId, messageId, pinned: !!updated.pinnedAt, message: updated, pins };
  await deliverToChannel(getIo(req), message.channelId, "message:pin", payload);
  res.json(payload);
});

// POST /api/messages/:messageId/report — flag someone else's message for
// the channel's admins (group panel) and server admins (/api/admin/reports)
router.post("/:messageId/report", async (req, res) => {
  const meId = req.user.id;
  const { messageId } = req.params;
  const message = await prisma.message.findUnique({
    where: { id: messageId },
    select: { id: true, channelId: true, senderId: true, isDeleted: true },
  });
  if (!message || message.isDeleted) return res.status(404).json({ error: "Message not found." });
  if (!(await ensureMember(meId, message.channelId))) return res.status(403).json({ error: "Not a member." });
  if (message.senderId === meId) return res.status(400).json({ error: "You can't report your own message." });
  const reason = typeof req.body?.reason === "string" ? req.body.reason.trim().slice(0, 500) : null;
  try {
    const report = await prisma.messageReport.create({
      data: { messageId, reporterId: meId, reason: reason || null },
    });
    res.status(201).json({ report });
  } catch (e) {
    // one report per member per message — re-reporting is a no-op
    if (e?.code === "P2002") return res.json({ ok: true, already: true });
    console.error("report failed", e);
    res.status(500).json({ error: "Couldn't file the report." });
  }
});

// POST /api/messages/:messageId/reactions — toggle emoji reaction { emoji }
router.post("/:messageId/reactions", async (req, res) => {
  const meId = req.user.id;
  const { messageId } = req.params;
  const emoji = (req.body?.emoji ?? "").trim().slice(0, 16);
  if (!emoji) return res.status(400).json({ error: "Emoji required." });
  const existing = await prisma.message.findUnique({ where: { id: messageId } });
  if (!existing) return res.status(404).json({ error: "Message not found." });
  if (!(await ensureMember(meId, existing.channelId))) return res.status(403).json({ error: "Not a member." });
  const prev = await prisma.reaction.findUnique({
    where: { messageId_userId_emoji: { messageId, userId: meId, emoji } },
  });
  let added;
  if (prev) {
    await prisma.reaction.delete({ where: { id: prev.id } });
    added = false;
  } else {
    await prisma.reaction.create({ data: { messageId, userId: meId, emoji } });
    added = true;
  }
  const reactions = await prisma.reaction.findMany({
    where: { messageId },
    include: { user: { select: { id: true, username: true } } },
  });
  const payload = { messageId, channelId: existing.channelId, reactions, added, emoji, userId: meId };
  await deliverToChannel(getIo(req), existing.channelId, "reaction_updated", payload);
  res.json(payload);
});

export default router;
