import { Router } from "express";
import { prisma } from "../prisma.js";
import { authMiddleware } from "../middleware/auth.js";
import { refreshFullyRead, grantHistoryReceipts } from "../receipts.js";
import { deliverToChannel, getUserSocketIds } from "../fanout.js";
import { removeUploadFile, resolveUploadUrl } from "../uploads.js";

const router = Router();
router.use(authMiddleware);

const memberUserSelect = { id: true, username: true, status: true, lastSeen: true, avatarUrl: true };

function channelDTO(c, meId) {
  const others = c.members.filter((m) => m.userId !== meId);
  const mine = c.members.find((m) => m.userId === meId);
  const lastMessage = c.messages?.[0] ?? null;
  let displayName = c.name;
  if (!c.isGroup) {
    displayName = others[0]?.user.username ?? c.name ?? "Direct message";
  }
  const peer = !c.isGroup
    ? others[0] ? { ...others[0].user, role: others[0].role } : null
    : null;
  return {
    id: c.id,
    name: displayName,
    isGroup: c.isGroup,
    onlyAdminsCanAdd: c.onlyAdminsCanAdd ?? false,
    muted: mine?.muted ?? false,
    archived: mine?.archived ?? false,
    imageUrl: c.imageUrl ?? null,
    mentions: 0, // unread "mentions you" count — filled in by the list route
    pins: 0, // pinned-message count — filled in by the list route
    createdAt: c.createdAt,
    peer,
    members: c.members.map((m) => ({ ...m.user, role: m.role })),
    lastMessage,
  };
}

async function myMembership(meId, channelId) {
  return prisma.channelMember.findUnique({ where: { userId_channelId: { userId: meId, channelId } } });
}

// GET /api/channels — my channels with last message + unread count
router.get("/", async (req, res) => {
  const meId = req.user.id;
  const memberships = await prisma.channelMember.findMany({
    where: { userId: meId },
    include: {
      channel: {
        include: {
          members: { include: { user: { select: memberUserSelect } } },
          messages: { orderBy: { createdAt: "desc" }, take: 1, include: { sender: { select: { id: true, username: true, avatarUrl: true } }, reactions: { include: { user: { select: { id: true, username: true } } } }, attachment: true } },
        },
      },
    },
  });
  const channels = memberships.map((m) => m.channel);
  // unread counts — per-user receipts, so one member reading never
  // clears another member's badge (the old isRead-flag bug).
  // firstUnreadId = oldest still-unread message, so the client can offer
  // "jump to first unread" when the conversation is opened.
  // Batched into 2 queries total (was 2 per channel — an N+1).
  const ids = channels.map((c) => c.id);
  const notReadByMe = { channelId: { in: ids }, senderId: { not: meId }, receipts: { none: { userId: meId } } };
  const [countRows, oldestRows, mentionRows, pinRows] = await Promise.all([
    prisma.message.groupBy({
      by: ["channelId"],
      where: notReadByMe,
      _count: { _all: true },
    }),
    prisma.message.findMany({
      where: notReadByMe,
      orderBy: [{ channelId: "asc" }, { createdAt: "asc" }],
      select: { id: true, channelId: true },
    }),
    // unread messages that @mention me (deleted ones don't count)
    prisma.mention.findMany({
      where: {
        userId: meId,
        message: { channelId: { in: ids }, senderId: { not: meId }, isDeleted: false, receipts: { none: { userId: meId } } },
      },
      select: { message: { select: { channelId: true } } },
    }),
    // rooms with pinned messages get a glyph in the sidebar
    prisma.message.groupBy({
      by: ["channelId"],
      where: { channelId: { in: ids }, pinnedAt: { not: null } },
      _count: { _all: true },
    }),
  ]);
  const unreadBy = new Map(countRows.map((r) => [r.channelId, r._count._all]));
  const mentionBy = new Map();
  for (const r of mentionRows) mentionBy.set(r.message.channelId, (mentionBy.get(r.message.channelId) ?? 0) + 1);
  const pinsBy = new Map(pinRows.map((r) => [r.channelId, r._count._all]));
  const firstBy = new Map();
  for (const m of oldestRows) if (!firstBy.has(m.channelId)) firstBy.set(m.channelId, m.id);
  const withUnread = channels.map((c) => {
    const unread = unreadBy.get(c.id) ?? 0;
    return {
      ...channelDTO(c, meId),
      unread,
      mentions: mentionBy.get(c.id) ?? 0,
      pins: pinsBy.get(c.id) ?? 0,
      firstUnreadId: unread > 0 ? firstBy.get(c.id) ?? null : null,
    };
  });
  // sort by last message recency
  withUnread.sort(
    (a, b) => new Date(b.lastMessage?.createdAt ?? b.createdAt) - new Date(a.lastMessage?.createdAt ?? a.createdAt)
  );
  res.json({ channels: withUnread });
});

// POST /api/channels/dm — get-or-create 1:1 channel
router.post("/dm", async (req, res) => {
  const meId = req.user.id;
  const { userId } = req.body ?? {};
  if (!userId || userId === meId) return res.status(400).json({ error: "Invalid peer." });
  const peer = await prisma.user.findUnique({ where: { id: userId } });
  if (!peer) return res.status(404).json({ error: "User not found." });
  // blocks run both ways — neither party can open the DM
  const blocked = await prisma.userBlock.findFirst({
    where: {
      OR: [
        { blockerId: meId, blockedId: userId },
        { blockerId: userId, blockedId: meId },
      ],
    },
  });
  if (blocked) {
    return res.status(403).json({
      error: blocked.blockerId === meId ? "You blocked this user." : "You can't start a conversation with this user.",
    });
  }

  // find existing non-group channel containing exactly these two users
  const existing = await prisma.channel.findFirst({
    where: {
      isGroup: false,
      members: { some: { userId: meId } },
      AND: [{ members: { some: { userId } } }],
    },
    include: {
      members: { include: { user: { select: memberUserSelect } } },
      messages: { orderBy: { createdAt: "desc" }, take: 1, include: { sender: { select: { id: true, username: true, avatarUrl: true } }, attachment: true } },
    },
  });
  // ensure exactly 2 members (avoid matching a group that happens to contain both)
  if (existing && existing.members.length === 2) {
    return res.json({ channel: { ...channelDTO(existing, meId), unread: 0 } });
  }
  const created = await prisma.channel.create({
    data: {
      isGroup: false,
      name: null,
      members: { create: [{ userId: meId }, { userId }] },
    },
    include: {
      members: { include: { user: { select: memberUserSelect } } },
      messages: { orderBy: { createdAt: "desc" }, take: 1 },
    },
  });
  res.status(201).json({ channel: { ...channelDTO(created, meId), unread: 0 } });
});

// POST /api/channels/group — create group room
router.post("/group", async (req, res) => {
  const meId = req.user.id;
  const { name, memberIds } = req.body ?? {};
  if (!name?.trim()) return res.status(400).json({ error: "Group name required." });
  const ids = [...new Set([meId, ...((memberIds ?? []).filter((id) => id !== meId))])];
  const created = await prisma.channel.create({
    data: {
      isGroup: true,
      name: name.trim().slice(0, 60),
      members: {
        create: ids.map((userId) => ({ userId, role: userId === meId ? "ADMIN" : "MEMBER" })),
      },
    },
    include: {
      members: { include: { user: { select: memberUserSelect } } },
      messages: { orderBy: { createdAt: "desc" }, take: 1 },
    },
  });
  res.status(201).json({ channel: { ...channelDTO(created, meId), unread: 0 } });
});

function getIo(req) {
  try {
    return req.app.get("io");
  } catch {
    return null;
  }
}

const fullInclude = {
  members: { include: { user: { select: memberUserSelect } } },
  messages: {
    orderBy: { createdAt: "desc" },
    take: 1,
    include: {
      sender: { select: { id: true, username: true, avatarUrl: true } },
      attachment: true,
    },
  },
};

async function requireGroupMember(meId, channelId) {
  const channel = await prisma.channel.findUnique({ where: { id: channelId } });
  if (!channel) return { error: 404 };
  if (!channel.isGroup) return { error: 400 };
  const member = await prisma.channelMember.findUnique({
    where: { userId_channelId: { userId: meId, channelId } },
  });
  if (!member) return { error: 403 };
  return { channel };
}

async function loadDTO(channelId, meId) {
  const full = await prisma.channel.findUnique({ where: { id: channelId }, include: fullInclude });
  return { ...channelDTO(full, meId), unread: 0 };
}

// PATCH /api/channels/:channelId — group settings.
// { muted, archived } any member, any channel type (personal switches).
// { name } any member; { onlyAdminsCanAdd } admins only.
router.patch("/:channelId", async (req, res) => {
  const meId = req.user.id;
  const { channelId } = req.params;
  // personal settings first — mute/archive apply to DMs too, need no admin
  // gate, and must never be broadcast (they're only meaningful to one member)
  if (req.body?.muted !== undefined || req.body?.archived !== undefined) {
    const mine = await myMembership(meId, channelId);
    if (!mine) return res.status(403).json({ error: "Not a member." });
    const data = {};
    if (req.body.muted !== undefined) data.muted = !!req.body.muted;
    if (req.body.archived !== undefined) data.archived = !!req.body.archived;
    await prisma.channelMember.update({ where: { id: mine.id }, data });
    return res.json({ channel: await loadDTO(channelId, meId) });
  }
  const gate = await requireGroupMember(meId, channelId);
  if (gate.error) return res.status(gate.error).json({ error: "Not allowed." });
  const data = {};
  if (req.body?.name !== undefined) {
    const name = String(req.body.name ?? "").trim().slice(0, 60);
    if (!name) return res.status(400).json({ error: "Group name required." });
    data.name = name;
  }
  if (req.body?.onlyAdminsCanAdd !== undefined) {
    const mine = await myMembership(meId, channelId);
    if (mine?.role !== "ADMIN") return res.status(403).json({ error: "Only admins can change this." });
    data.onlyAdminsCanAdd = !!req.body.onlyAdminsCanAdd;
  }
  if (req.body?.imageUrl !== undefined) {
    // group rooms only (DMs show the peer's avatar); group admins or server
    // admins decide the room's face
    const chan = await prisma.channel.findUnique({ where: { id: channelId }, select: { isGroup: true } });
    if (!chan?.isGroup) return res.status(400).json({ error: "Only group rooms have an image." });
    const [mine, me] = await Promise.all([
      myMembership(meId, channelId),
      prisma.user.findUnique({ where: { id: meId }, select: { isAdmin: true } }),
    ]);
    if (mine?.role !== "ADMIN" && !me?.isAdmin) {
      return res.status(403).json({ error: "Only admins can change the room image." });
    }
    const raw = req.body.imageUrl;
    if (raw === null || raw === "") {
      data.imageUrl = null;
    } else {
      // must be a file WE stored — never trust a raw path (same rule as avatars)
      const filename = resolveUploadUrl(raw);
      if (!filename) return res.status(400).json({ error: "Upload the image first." });
      // uploads also accept PDFs/text — a room image must actually render
      if (!/\.(png|jpe?g|gif|webp)$/i.test(filename)) {
        return res.status(400).json({ error: "Room images must be PNG, JPG, GIF or WebP." });
      }
      data.imageUrl = `/uploads/${filename}`;
    }
  }
  if (Object.keys(data).length === 0) return res.status(400).json({ error: "Nothing to update." });
  await prisma.channel.update({ where: { id: channelId }, data });
  const channel = await loadDTO(channelId, meId);
  await deliverToChannel(getIo(req), channelId, "channel:updated", { channel });
  res.json({ channel });
});

// POST /api/channels/:channelId/members — add members { memberIds[] }.
// Open groups: any member. Locked groups (onlyAdminsCanAdd): admins only.
router.post("/:channelId/members", async (req, res) => {
  const meId = req.user.id;
  const { channelId } = req.params;
  const gate = await requireGroupMember(meId, channelId);
  if (gate.error) return res.status(gate.error).json({ error: "Not allowed." });
  if (gate.channel.onlyAdminsCanAdd) {
    const mine = await myMembership(meId, channelId);
    if (mine?.role !== "ADMIN") return res.status(403).json({ error: "Only admins can add members." });
  }
  const ids = [...new Set((req.body?.memberIds ?? []).filter((id) => typeof id === "string"))].slice(0, 50);
  if (ids.length === 0) return res.status(400).json({ error: "No members given." });
  const existingUsers = await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true } });
  const found = new Set(existingUsers.map((u) => u.id));
  const already = await prisma.channelMember.findMany({ where: { channelId }, select: { userId: true } });
  const have = new Set(already.map((m) => m.userId));
  const fresh = ids.filter((id) => found.has(id) && !have.has(id));
  if (fresh.length === 0) return res.status(409).json({ error: "Everyone is already in the group." });
  await prisma.channelMember.createMany({ data: fresh.map((userId) => ({ userId, channelId })) });
  // newcomers get receipts for existing history (they weren't here — nothing
  // should show unread for them) without disturbing anyone's Seen state:
  // every old message keeps/gains full coverage, never loses it
  try {
    await grantHistoryReceipts(channelId, fresh);
  } catch (e) {
    console.error("joiner receipt backfill failed", e);
  }
  const channel = await loadDTO(channelId, meId);
  const io = getIo(req);
  await deliverToChannel(io, channelId, "channel:updated", { channel });
  // nudge the added members so their lists refresh even mid-session
  if (io) for (const id of fresh) io.to(`user:${id}`).emit("channel:new", { channelId });
  res.status(201).json({ channel, added: fresh });
});

// DELETE /api/channels/:channelId/members/:userId — leave (self, always
// allowed) or remove someone else (admins only)
router.delete("/:channelId/members/:userId", async (req, res) => {
  const meId = req.user.id;
  const { channelId, userId } = req.params;
  const gate = await requireGroupMember(meId, channelId);
  if (gate.error) return res.status(gate.error).json({ error: "Not allowed." });
  if (userId !== meId) {
    const mine = await myMembership(meId, channelId);
    if (mine?.role !== "ADMIN") return res.status(403).json({ error: "Only admins can remove members." });
  }
  const target = await prisma.channelMember.findUnique({
    where: { userId_channelId: { userId, channelId } },
  });
  if (!target) return res.status(404).json({ error: "Not a member." });
  await prisma.channelMember.delete({ where: { id: target.id } });
  const io = getIo(req);
  if (io) io.to(`user:${userId}`).emit("channel:removed", { channelId });
  // someone leaving can complete reads (fewer people left to read)
  const freshFlips = await refreshFullyRead(channelId);
  if (freshFlips.length > 0 && io) {
    await deliverToChannel(io, channelId, "messages_read", {
      channelId,
      readerId: userId,
      readAt: new Date().toISOString(),
      messageIds: freshFlips,
    });
  }
  const channel = await loadDTO(channelId, meId);
  await deliverToChannel(io, channelId, "channel:updated", { channel });
  res.json({ channel, removed: userId, left: userId === meId });
});

// DELETE /api/channels/:channelId — destroy a DM for BOTH participants.
// (A one-sided DM is a broken artifact; groups use member-removal/leave.)
router.delete("/:channelId", async (req, res) => {
  const meId = req.user.id;
  const { channelId } = req.params;
  const channel = await prisma.channel.findUnique({
    where: { id: channelId },
    include: { members: { select: { userId: true } } },
  });
  if (!channel) return res.status(404).json({ error: "Channel not found." });
  if (channel.isGroup) return res.status(400).json({ error: "Groups can't be deleted — leave instead." });
  if (!channel.members.some((m) => m.userId === meId)) return res.status(403).json({ error: "Not a member." });
  const memberIds = channel.members.map((m) => m.userId);
  // collect stored files before the cascade wipes the rows
  const msgs = await prisma.message.findMany({
    where: { channelId },
    select: { attachment: { select: { url: true } } },
  });
  const files = msgs.map((m) => m.attachment?.url).filter(Boolean);
  await prisma.message.updateMany({ where: { channelId }, data: { replyToId: null } });
  // cascade removes messages, receipts, reactions, attachments, reports,
  // and memberships
  await prisma.channel.delete({ where: { id: channelId } });
  for (const url of files) removeUploadFile(url);
  // tell both sides live — members are gone, so hit personal rooms directly
  const io = getIo(req);
  if (io) {
    for (const uid of memberIds) {
      for (const sid of getUserSocketIds(uid)) io.to(sid).emit("channel:removed", { channelId });
    }
  }
  res.json({ ok: true });
});

// POST /api/channels/:channelId/admins — promote a member { userId } (admins only)
router.post("/:channelId/admins", async (req, res) => {
  const meId = req.user.id;
  const { channelId } = req.params;
  const { userId } = req.body ?? {};
  const gate = await requireGroupMember(meId, channelId);
  if (gate.error) return res.status(gate.error).json({ error: "Not allowed." });
  const mine = await myMembership(meId, channelId);
  if (mine?.role !== "ADMIN") return res.status(403).json({ error: "Only admins can do this." });
  const target = await prisma.channelMember.findUnique({ where: { userId_channelId: { userId, channelId } } });
  if (!target) return res.status(404).json({ error: "Not a member." });
  await prisma.channelMember.update({ where: { id: target.id }, data: { role: "ADMIN" } });
  const channel = await loadDTO(channelId, meId);
  await deliverToChannel(getIo(req), channelId, "channel:updated", { channel });
  res.json({ channel });
});

// DELETE /api/channels/:channelId/admins/:userId — demote to member
// (admins only, never the last admin)
router.delete("/:channelId/admins/:userId", async (req, res) => {
  const meId = req.user.id;
  const { channelId, userId } = req.params;
  const gate = await requireGroupMember(meId, channelId);
  if (gate.error) return res.status(gate.error).json({ error: "Not allowed." });
  const mine = await myMembership(meId, channelId);
  if (mine?.role !== "ADMIN") return res.status(403).json({ error: "Only admins can do this." });
  const target = await prisma.channelMember.findUnique({ where: { userId_channelId: { userId, channelId } } });
  if (!target) return res.status(404).json({ error: "Not a member." });
  const adminCount = await prisma.channelMember.count({ where: { channelId, role: "ADMIN" } });
  if (target.role === "ADMIN" && adminCount <= 1) {
    return res.status(400).json({ error: "A group needs at least one admin." });
  }
  await prisma.channelMember.update({ where: { id: target.id }, data: { role: "MEMBER" } });
  const channel = await loadDTO(channelId, meId);
  await deliverToChannel(getIo(req), channelId, "channel:updated", { channel });
  res.json({ channel });
});

// moderation rights over a channel: server admins anywhere, group admins
// inside their own groups (DMs have no admins besides server admins)
async function canModerateChannel(meId, channelId, isGroup) {
  const me = await prisma.user.findUnique({ where: { id: meId }, select: { isAdmin: true } });
  if (me?.isAdmin) return true;
  if (!isGroup) return false;
  const mine = await prisma.channelMember.findUnique({
    where: { userId_channelId: { userId: meId, channelId } },
    select: { role: true },
  });
  return mine?.role === "ADMIN";
}

// GET /api/channels/:channelId/reports — open reports on this group's
// messages, for group admins (server admins see everything via /api/admin)
router.get("/:channelId/reports", async (req, res) => {
  const meId = req.user.id;
  const { channelId } = req.params;
  const ch = await prisma.channel.findUnique({ where: { id: channelId }, select: { isGroup: true } });
  if (!ch) return res.status(404).json({ error: "Channel not found." });
  if (!(await canModerateChannel(meId, channelId, ch.isGroup))) {
    return res.status(403).json({ error: "Admins only." });
  }
  const reports = await prisma.messageReport.findMany({
    where: { status: "OPEN", message: { channelId } },
    include: {
      reporter: { select: { id: true, username: true } },
      message: {
        select: {
          id: true,
          content: true,
          isDeleted: true,
          createdAt: true,
          sender: { select: { id: true, username: true } },
        },
      },
    },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  res.json({ reports });
});

// POST /api/channels/:channelId/reports/:reportId/dismiss — reviewed, done
router.post("/:channelId/reports/:reportId/dismiss", async (req, res) => {
  const meId = req.user.id;
  const { channelId, reportId } = req.params;
  const ch = await prisma.channel.findUnique({ where: { id: channelId }, select: { isGroup: true } });
  if (!ch) return res.status(404).json({ error: "Channel not found." });
  if (!(await canModerateChannel(meId, channelId, ch.isGroup))) {
    return res.status(403).json({ error: "Admins only." });
  }
  const report = await prisma.messageReport.findFirst({
    where: { id: reportId, message: { channelId } },
  });
  if (!report) return res.status(404).json({ error: "Report not found." });
  const updated = await prisma.messageReport.update({ where: { id: report.id }, data: { status: "DISMISSED" } });
  res.json({ report: updated });
});

export default router;
