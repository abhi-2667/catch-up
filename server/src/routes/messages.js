import { Router } from "express";
import { prisma } from "../prisma.js";
import { authMiddleware } from "../middleware/auth.js";
import { markChannelRead } from "../receipts.js";
import { deliverToChannel } from "../fanout.js";
import { removeUploadFile } from "../uploads.js";
import { canModerate, syncMentions, pollInclude } from "../messageOps.js";
import {
  validate,
  messageParams,
  channelParams,
  messageListQuery,
  messageSearchQuery,
  editMessageBody,
  pinBody,
  reportBody,
  reactionBody,
  pollVoteBody,
  pollCloseBody,
} from "../validation.js";

const router = Router();
router.use(authMiddleware);

const messageInclude = {
  sender: { select: { id: true, username: true, avatarUrl: true } },
  reactions: { include: { user: { select: { id: true, username: true } } } },
  attachment: true,
  pinner: { select: { id: true, username: true, avatarUrl: true } },
  poll: pollInclude,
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
  // a declined message request is no longer mine — every read/write path
  // that funnels through here shuts for it (pending requests still read:
  // peeking at a request counts as a read, exactly like Instagram)
  return !!m && !m.hiddenAt;
}

// canModerate + syncMentions now live in src/messageOps.js — shared with the
// socket handlers so REST and live paths enforce one rule.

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
router.get("/info/:messageId", validate({ params: messageParams }), async (req, res) => {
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
router.get("/search", validate({ query: messageSearchQuery }), async (req, res) => {
  const meId = req.user.id;
  // q is trimmed/truncated, limit clamped, blank channelId dropped by the schema
  const { q, limit, channelId = null } = req.validatedQuery;
  if (!q) return res.json({ results: [], hasMore: false });
  const memberships = await prisma.channelMember.findMany({ where: { userId: meId, hiddenAt: null }, select: { channelId: true } });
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
router.get("/:channelId", validate({ params: channelParams, query: messageListQuery }), async (req, res) => {
  const meId = req.user.id;
  const { channelId } = req.params;
  if (!(await ensureMember(meId, channelId))) return res.status(403).json({ error: "Not a member." });
  // limit is clamped and every cursor already validated as an ISO date/id
  const { limit, before, beforeId, after, afterId, around } = req.validatedQuery;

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

  // forward paging: strictly newer than (after, afterId) in total order.
  // Returns oldest-first so the client can append to the bottom, plus a
  // hasMoreAfter flag (fetched via one extra probe row).
  if (after) {
    const d = new Date(after);
    if (isNaN(d.getTime())) return res.status(400).json({ error: "Invalid after cursor." });
    const rows = await prisma.message.findMany({
      where: {
        channelId,
        OR: afterId
          ? [{ createdAt: { gt: d } }, { createdAt: d, id: { gt: String(afterId) } }]
          : [{ createdAt: { gt: d } }],
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: limit + 1,
      include: messageInclude,
    });
    const hasMoreAfter = rows.length > limit;
    return res.json({ messages: rows.slice(0, limit), hasMoreAfter });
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
  // declined requests (hiddenAt) are not in my sidebar — "mark all read"
  // must not mint receipts for threads I never opened
  const rows = await prisma.channelMember.findMany({
    where: { userId: meId, hiddenAt: null },
    select: { channelId: true },
  });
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
router.post("/:channelId/read", validate({ params: channelParams }), async (req, res) => {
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
router.get("/:channelId/pins", validate({ params: channelParams }), async (req, res) => {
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

// GET /api/messages/:channelId/media — every attachment in the room, newest
// first (the "shared media" gallery). Deleted messages' files don't count.
router.get("/:channelId/media", validate({ params: channelParams }), async (req, res) => {
  const meId = req.user.id;
  const { channelId } = req.params;
  if (!(await ensureMember(meId, channelId))) return res.status(403).json({ error: "Not a member." });
  const rows = await prisma.attachment.findMany({
    where: { message: { channelId, isDeleted: false } },
    orderBy: { createdAt: "desc" },
    take: 301,
    include: {
      message: {
        select: {
          id: true,
          channelId: true,
          createdAt: true,
          senderId: true,
          sender: { select: { id: true, username: true } },
        },
      },
    },
  });
  const hasMore = rows.length > 300;
  res.json({
    items: rows.slice(0, 300).map((a) => ({
      messageId: a.messageId,
      message: a.message,
      url: a.url,
      name: a.name,
      mimeType: a.mimeType,
      size: a.size,
      createdAt: a.createdAt,
    })),
    hasMore,
  });
});

// PUT /api/messages/:messageId — edit own message (caption may be emptied
// only when the message carries an attachment)
router.put("/:messageId", validate({ params: messageParams, body: editMessageBody }), async (req, res) => {
  const meId = req.user.id;
  const { messageId } = req.params;
  const content = req.body.content;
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
  // re-resolve mentions like the socket path — added names get pinged and
  // counted, dropped names lose their rows (previously edits made over REST
  // left stale mention rows behind)
  const io = getIo(req);
  const freshMentions = await syncMentions(messageId, existing.channelId, meId, content);
  await deliverToChannel(io, updated.channelId, "message_updated", updated);
  if (io) for (const u of freshMentions) io.to(`user:${u.id}`).emit("mention", { message: updated, channelId: updated.channelId });
  res.json({ message: updated });
});

// DELETE /api/messages/:messageId — own message, or any message when
// moderating (server admin, or group admin in that group)
router.delete("/:messageId", validate({ params: messageParams }), async (req, res) => {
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
router.post("/:messageId/pin", validate({ params: messageParams, body: pinBody }), async (req, res) => {
  const meId = req.user.id;
  const { messageId } = req.params;
  const pinned = req.body.pinned ?? true;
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
router.post("/:messageId/report", validate({ params: messageParams, body: reportBody }), async (req, res) => {
  const meId = req.user.id;
  const { messageId } = req.params;
  const message = await prisma.message.findUnique({
    where: { id: messageId },
    select: { id: true, channelId: true, senderId: true, isDeleted: true },
  });
  if (!message || message.isDeleted) return res.status(404).json({ error: "Message not found." });
  if (!(await ensureMember(meId, message.channelId))) return res.status(403).json({ error: "Not a member." });
  if (message.senderId === meId) return res.status(400).json({ error: "You can't report your own message." });
  // schema: trimmed, capped at 500, blank → null
  const reason = req.body.reason;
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
router.post("/:messageId/reactions", validate({ params: messageParams, body: reactionBody }), async (req, res) => {
  const meId = req.user.id;
  const { messageId } = req.params;
  const emoji = req.body.emoji;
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

// ---- polls -----------------------------------------------------------------
// Votes travel over REST (one round-trip per click) but the RESULT is
// broadcast to the whole room so everyone's bars update live.

// POST /api/messages/:messageId/poll/vote — cast (or move) my vote { optionId }
router.post("/:messageId/poll/vote", validate({ params: messageParams, body: pollVoteBody }), async (req, res) => {
  const meId = req.user.id;
  const { messageId } = req.params;
  const { optionId } = req.body;
  const message = await prisma.message.findUnique({
    where: { id: messageId },
    select: { id: true, channelId: true, isDeleted: true },
  });
  if (!message || message.isDeleted) return res.status(404).json({ error: "Message not found." });
  if (!(await ensureMember(meId, message.channelId))) return res.status(403).json({ error: "Not a member." });
  const poll = await prisma.poll.findUnique({
    where: { messageId },
    include: { options: { select: { id: true } } },
  });
  if (!poll) return res.status(404).json({ error: "No poll on this message." });
  if (poll.closedAt) return res.status(400).json({ error: "This poll is closed." });
  if (!poll.options.some((o) => o.id === optionId)) {
    return res.status(400).json({ error: "Unknown poll option." });
  }
  // one vote per person: clicking a different option MOVES the vote,
  // clicking your own choice again WITHDRAWS it (unique pollId+userId)
  const mine = await prisma.pollVote.findUnique({
    where: { pollId_userId: { pollId: poll.id, userId: meId } },
    select: { optionId: true },
  });
  if (mine?.optionId === optionId) {
    await prisma.pollVote.delete({
      where: { pollId_userId: { pollId: poll.id, userId: meId } },
    });
  } else {
    await prisma.pollVote.upsert({
      where: { pollId_userId: { pollId: poll.id, userId: meId } },
      create: { pollId: poll.id, optionId, userId: meId },
      update: { optionId },
    });
  }
  const fresh = await prisma.poll.findUnique({ where: { id: poll.id }, include: pollInclude.include });
  const payload = { messageId, channelId: message.channelId, poll: fresh };
  await deliverToChannel(getIo(req), message.channelId, "poll_updated", payload);
  res.json(payload);
});

// POST /api/messages/:messageId/poll/close — close or reopen { closed }
// (creator only; group admins may moderate)
router.post("/:messageId/poll/close", validate({ params: messageParams, body: pollCloseBody }), async (req, res) => {
  const meId = req.user.id;
  const { messageId } = req.params;
  const closed = req.body.closed ?? true;
  const message = await prisma.message.findUnique({
    where: { id: messageId },
    select: { id: true, channelId: true, senderId: true, isDeleted: true },
  });
  if (!message || message.isDeleted) return res.status(404).json({ error: "Message not found." });
  if (!(await ensureMember(meId, message.channelId))) return res.status(403).json({ error: "Not a member." });
  const poll = await prisma.poll.findUnique({ where: { messageId }, select: { creatorId: true } });
  if (!poll) return res.status(404).json({ error: "No poll on this message." });
  if (poll.creatorId !== meId && !(await canModerate(meId, message))) {
    return res.status(403).json({ error: "Only the poll creator can do that." });
  }
  const updated = await prisma.poll.update({
    where: { messageId },
    data: closed ? { closedAt: new Date() } : { closedAt: null },
    include: pollInclude.include,
  });
  const payload = { messageId, channelId: message.channelId, poll: updated };
  await deliverToChannel(getIo(req), message.channelId, "poll_updated", payload);
  res.json(payload);
});

export default router;
