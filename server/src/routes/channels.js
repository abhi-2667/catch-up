import { Router } from "express";
import { prisma } from "../prisma.js";
import { authMiddleware } from "../middleware/auth.js";
import { refreshFullyRead, grantHistoryReceipts } from "../receipts.js";
import { deliverToChannel, getUserSocketIds } from "../fanout.js";
import { removeUploadFile, resolveUploadUrl, ownsUpload } from "../uploads.js";
import { pollInclude } from "../messageOps.js";
import { viewerContext, maskPresence } from "../social.js";
import {
  validate,
  dmBody,
  groupBody,
  channelPatchBody,
  addMembersBody,
  adminBody,
  channelParams,
  channelMemberParams,
  channelReportParams,
} from "../validation.js";

const router = Router();
router.use(authMiddleware);

const memberUserSelect = {
  id: true,
  username: true,
  status: true,
  lastSeen: true,
  avatarUrl: true,
  isPrivate: true,
  statusEmoji: true,
  statusText: true,
  statusClearAt: true,
};

// `maskMap` (viewer-specific) carries presence-filtered copies of member
// rows — a private peer with no accepted follow shows as offline here.
// `isRequest` marks the DMs still sitting in MY message requests: accepted
// only once I create, reply to, accept, or follow the other side.
function channelDTO(c, meId, maskMap) {
  const others = c.members.filter((m) => m.userId !== meId);
  const mine = c.members.find((m) => m.userId === meId);
  const lastMessage = c.messages?.[0] ?? null;
  const masked = (u) => (maskMap && u ? maskMap.get(u.id) ?? u : u);
  let displayName = c.name;
  if (!c.isGroup) {
    displayName = masked(others[0]?.user)?.username ?? c.name ?? "Direct message";
  }
  const peer = !c.isGroup
    ? others[0] ? { ...masked(others[0].user), role: others[0].role } : null
    : null;
  return {
    id: c.id,
    name: displayName,
    isGroup: c.isGroup,
    isRequest: !c.isGroup && !!mine && !mine.acceptedAt,
    onlyAdminsCanAdd: c.onlyAdminsCanAdd ?? false,
    muted: mine?.muted ?? false,
    archived: mine?.archived ?? false,
    imageUrl: c.imageUrl ?? null,
    mentions: 0, // unread "mentions you" count — filled in by the list route
    pins: 0, // pinned-message count — filled in by the list route
    createdAt: c.createdAt,
    peer,
    members: c.members.map((m) => ({ ...masked(m.user), role: m.role })),
    lastMessage,
  };
}

// Presence mask for a batch of member rows: ONE follower query per call,
// then channelDTO applies it per user id.
async function maskMapFor(meId, userRows) {
  const ctx = await viewerContext(meId);
  return new Map(maskPresence(userRows ?? [], ctx).map((u) => [u.id, u]));
}

async function myMembership(meId, channelId) {
  return prisma.channelMember.findUnique({ where: { userId_channelId: { userId: meId, channelId } } });
}

// GET /api/channels — my channels with last message + unread count.
// Declined requests (hiddenAt) are gone from my side entirely.
router.get("/", async (req, res) => {
  const meId = req.user.id;
  const memberships = await prisma.channelMember.findMany({
    where: { userId: meId, hiddenAt: null },
    include: {
      channel: {
        include: {
          members: { include: { user: { select: memberUserSelect } } },
          messages: { orderBy: { createdAt: "desc" }, take: 1, include: { sender: { select: { id: true, username: true, avatarUrl: true } }, reactions: { include: { user: { select: { id: true, username: true } } } }, attachment: true, poll: pollInclude } },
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
  const [countRows, mentionRows, pinRows] = await Promise.all([
    prisma.message.groupBy({
      by: ["channelId"],
      where: notReadByMe,
      _count: { _all: true },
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
  // One indexed LIMIT 1 per channel that actually has unread messages. The
  // old version materialised every unread row just to keep the oldest one.
  const oldestRows = await Promise.all(
    countRows.map((r) =>
      prisma.message.findFirst({
        where: { ...notReadByMe, channelId: r.channelId },
        orderBy: { createdAt: "asc" },
        select: { id: true, channelId: true },
      })
    )
  );
  const unreadBy = new Map(countRows.map((r) => [r.channelId, r._count._all]));
  const mentionBy = new Map();
  for (const r of mentionRows) mentionBy.set(r.message.channelId, (mentionBy.get(r.message.channelId) ?? 0) + 1);
  const pinsBy = new Map(pinRows.map((r) => [r.channelId, r._count._all]));
  const firstBy = new Map();
  for (const m of oldestRows) if (!firstBy.has(m.channelId)) firstBy.set(m.channelId, m.id);
  // Presence mask for every member across my whole list — one follower
  // query for all channels at once (never N+1 per channel).
  const maskMap = await maskMapFor(meId, channels.flatMap((c) => c.members.map((m) => m.user)));
  const withUnread = channels.map((c) => {
    const unread = unreadBy.get(c.id) ?? 0;
    return {
      ...channelDTO(c, meId, maskMap),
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

// POST /api/channels/dm — get-or-create 1:1 channel.
// Instagram's DM rule, enforced right here: the CREATOR accepts the thread
// immediately (their side is a normal inbox chat), while the PEER's side is
// accepted only if they already follow the creator — otherwise the thread
// lands in their Message requests. Messaging someone again re-opens the
// conversation on the creator's side (undoing an old decline).
router.post("/dm", validate({ body: dmBody }), async (req, res) => {
  const meId = req.user.id;
  const { userId } = req.body;
  if (userId === meId) return res.status(400).json({ error: "Invalid peer." });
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

  const dmInclude = {
    members: { include: { user: { select: memberUserSelect } } },
    messages: { orderBy: { createdAt: "desc" }, take: 1, include: { sender: { select: { id: true, username: true, avatarUrl: true } }, attachment: true, poll: pollInclude } },
  };
  // find existing non-group channel containing exactly these two users
  const existing = await prisma.channel.findFirst({
    where: {
      isGroup: false,
      members: { some: { userId: meId } },
      AND: [{ members: { some: { userId } } }],
    },
    include: dmInclude,
  });
  // canonical pair key: unique in the DB, so two simultaneous "new chat"
  // requests converge on one row instead of creating duplicate DMs
  const dmKey = [meId, userId].sort().join(":");
  // ensure exactly 2 members (avoid matching a group that happens to contain both)
  if (existing && existing.members.length === 2) {
    // messaging someone = re-opening the conversation on MY side: takes an
    // old request into the inbox and un-declines a thread I dropped
    const mine = existing.members.find((m) => m.userId === meId);
    let fresh = existing;
    if (mine && (!mine.acceptedAt || mine.hiddenAt)) {
      await prisma.channelMember.update({ where: { id: mine.id }, data: { acceptedAt: new Date(), hiddenAt: null } });
      fresh = await prisma.channel.findUnique({ where: { id: existing.id }, include: dmInclude });
    }
    if (!fresh.dmKey) {
      await prisma.channel.update({ where: { id: fresh.id }, data: { dmKey } }).catch(() => {});
    }
    const maskMap = await maskMapFor(meId, fresh.members.map((m) => m.user));
    return res.json({ channel: { ...channelDTO(fresh, meId, maskMap), unread: 0 } });
  }
  // the peer's side starts accepted only when THEY follow me already —
  // anything else is a message request on their end
  const peerEdge = await prisma.follow.findUnique({
    where: { followerId_followingId: { followerId: userId, followingId: meId } },
    select: { status: true },
  });
  let created;
  try {
    created = await prisma.channel.create({
      data: {
        isGroup: false,
        name: null,
        dmKey,
        members: {
          create: [
            { userId: meId, acceptedAt: new Date() },
            { userId, ...(peerEdge?.status === "accepted" ? { acceptedAt: new Date() } : {}) },
          ],
        },
      },
      include: dmInclude,
    });
  } catch (e) {
    if (e?.code !== "P2002") throw e;
    // lost the race — the winner's row is the real conversation
    created = await prisma.channel.findUnique({ where: { dmKey }, include: dmInclude });
    if (!created) throw e;
    const mine = created.members.find((m) => m.userId === meId);
    if (mine && (!mine.acceptedAt || mine.hiddenAt)) {
      await prisma.channelMember.update({
        where: { id: mine.id },
        data: { acceptedAt: new Date(), hiddenAt: null },
      });
      created = await prisma.channel.findUnique({ where: { id: created.id }, include: dmInclude });
    }
  }
  const maskMap = await maskMapFor(meId, created.members.map((m) => m.user));
  res.status(201).json({ channel: { ...channelDTO(created, meId, maskMap), unread: 0 } });
});

// POST /api/channels/group — create group room
router.post("/group", validate({ body: groupBody }), async (req, res) => {
  const meId = req.user.id;
  // name is trimmed/limited and memberIds de-duplicated by the schema
  const { name, memberIds } = req.body;
  const requested = [...new Set([meId, ...memberIds.filter((id) => id !== meId)])];
  // never let a stale/forged id reach the FK constraint (used to be a 500)
  const existing = await prisma.user.findMany({ where: { id: { in: requested } }, select: { id: true } });
  const found = new Set(existing.map((u) => u.id));
  const ids = requested.filter((id) => id === meId || found.has(id));
  if (ids.length < requested.length) {
    return res.status(400).json({ error: "One or more members don't exist." });
  }
  const created = await prisma.channel.create({
    data: {
      isGroup: true,
      name,
      members: {
        create: ids.map((userId) => ({
          userId,
          role: userId === meId ? "ADMIN" : "MEMBER",
          acceptedAt: new Date(), // groups never route through message requests
        })),
      },
    },
    include: {
      members: { include: { user: { select: memberUserSelect } } },
      messages: { orderBy: { createdAt: "desc" }, take: 1 },
    },
  });
  const maskMap = await maskMapFor(meId, created.members.map((m) => m.user));
  res.status(201).json({ channel: { ...channelDTO(created, meId, maskMap), unread: 0 } });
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
      poll: pollInclude,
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
  const maskMap = await maskMapFor(meId, full ? full.members.map((m) => m.user) : []);
  return { ...channelDTO(full, meId, maskMap), unread: 0 };
}

// PATCH /api/channels/:channelId — group settings.
// { muted, archived } any member, any channel type (personal switches).
// { name } any member; { onlyAdminsCanAdd } admins only.
router.patch("/:channelId", validate({ params: channelParams, body: channelPatchBody }), async (req, res) => {
  const meId = req.user.id;
  const { channelId } = req.params;
  const body = req.body;
  const wantsGroup =
    body.name !== undefined || body.onlyAdminsCanAdd !== undefined || body.imageUrl !== undefined;
  // Validate the group gate BEFORE applying personal switches, so a request
  // that mixes both can't half-succeed and then return 403.
  if (wantsGroup) {
    const gate = await requireGroupMember(meId, channelId);
    if (gate.error) return res.status(gate.error).json({ error: "Not allowed." });
  }
  let personalChanged = false;
  // personal settings — mute/archive apply to DMs too, need no admin gate,
  // and must never be broadcast (they're only meaningful to one member)
  if (body.muted !== undefined || body.archived !== undefined) {
    const mine = await myMembership(meId, channelId);
    if (!mine) return res.status(403).json({ error: "Not a member." });
    const data = {};
    if (body.muted !== undefined) data.muted = body.muted;
    if (body.archived !== undefined) data.archived = body.archived;
    await prisma.channelMember.update({ where: { id: mine.id }, data });
    personalChanged = true;
  }
  const data = {};
  if (body.name !== undefined) {
    data.name = body.name;
  }
  if (body.onlyAdminsCanAdd !== undefined) {
    const mine = await myMembership(meId, channelId);
    if (mine?.role !== "ADMIN") return res.status(403).json({ error: "Only admins can change this." });
    data.onlyAdminsCanAdd = body.onlyAdminsCanAdd;
  }
  if (body.imageUrl !== undefined) {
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
    const raw = body.imageUrl;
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
      // must be a file THIS admin uploaded (server admins may moderate)
      if (!(await ownsUpload(meId, filename)) && !me?.isAdmin) {
        return res.status(403).json({ error: "Upload the image first." });
      }
      data.imageUrl = `/uploads/${filename}`;
    }
  }
  if (Object.keys(data).length === 0 && !personalChanged) {
    return res.status(400).json({ error: "Nothing to update." });
  }
  if (Object.keys(data).length > 0) {
    await prisma.channel.update({ where: { id: channelId }, data });
  }
  const channel = await loadDTO(channelId, meId);
  // Only group-level changes affect other members; personal mute/archive
  // must not trigger a refresh storm on everyone's sidebar.
  if (Object.keys(data).length > 0) {
    await deliverToChannel(getIo(req), channelId, "channel:updated", { channel });
  }
  res.json({ channel });
});

// POST /api/channels/:channelId/members — add members { memberIds[] }.
// Open groups: any member. Locked groups (onlyAdminsCanAdd): admins only.
router.post("/:channelId/members", validate({ params: channelParams, body: addMembersBody }), async (req, res) => {
  const meId = req.user.id;
  const { channelId } = req.params;
  const gate = await requireGroupMember(meId, channelId);
  if (gate.error) return res.status(gate.error).json({ error: "Not allowed." });
  if (gate.channel.onlyAdminsCanAdd) {
    const mine = await myMembership(meId, channelId);
    if (mine?.role !== "ADMIN") return res.status(403).json({ error: "Only admins can add members." });
  }
  // schema: trimmed, de-duplicated, capped at 50, non-empty
  const ids = req.body.memberIds;
  const existingUsers = await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true } });
  const found = new Set(existingUsers.map((u) => u.id));
  // a stale/forged id must be a clear 400, not a misleading "already added"
  // (or, before the schema existed, an FK error surfacing as a 500)
  if (ids.some((id) => !found.has(id))) {
    return res.status(400).json({ error: "One or more members don't exist." });
  }
  const already = await prisma.channelMember.findMany({ where: { channelId }, select: { userId: true } });
  const have = new Set(already.map((m) => m.userId));
  const fresh = ids.filter((id) => !have.has(id));
  if (fresh.length === 0) return res.status(409).json({ error: "Everyone is already in the group." });
  await prisma.channelMember.createMany({ data: fresh.map((userId) => ({ userId, channelId, acceptedAt: new Date() })) });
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

// POST /api/channels/:channelId/accept — take a message request into my
// inbox. (Also re-opens a request I declined earlier — changing my mind.)
router.post("/:channelId/accept", validate({ params: channelParams }), async (req, res) => {
  const meId = req.user.id;
  const { channelId } = req.params;
  const ch = await prisma.channel.findUnique({ where: { id: channelId }, select: { isGroup: true } });
  if (!ch) return res.status(404).json({ error: "Channel not found." });
  if (ch.isGroup) return res.status(400).json({ error: "Only message requests can be accepted." });
  const mine = await myMembership(meId, channelId);
  if (!mine) return res.status(403).json({ error: "Not a member." });
  if (mine.acceptedAt && !mine.hiddenAt) return res.json({ channel: await loadDTO(channelId, meId) });
  await prisma.channelMember.update({ where: { id: mine.id }, data: { acceptedAt: new Date(), hiddenAt: null } });
  res.json({ channel: await loadDTO(channelId, meId) });
});

// POST /api/channels/:channelId/decline — drop a request out of sight: it
// leaves my sidebar, fan-out to me stops, and the sender only ever sees
// "delivered" (never read). Restarting is their move — messaging me again
// or following each other re-opens the thread.
router.post("/:channelId/decline", validate({ params: channelParams }), async (req, res) => {
  const meId = req.user.id;
  const { channelId } = req.params;
  const ch = await prisma.channel.findUnique({ where: { id: channelId }, select: { isGroup: true } });
  if (!ch) return res.status(404).json({ error: "Channel not found." });
  if (ch.isGroup) return res.status(400).json({ error: "Leave groups instead." });
  const mine = await myMembership(meId, channelId);
  if (!mine) return res.status(403).json({ error: "Not a member." });
  if (mine.hiddenAt) return res.json({ ok: true });
  if (mine.acceptedAt) return res.status(400).json({ error: "This conversation is already accepted." });
  await prisma.channelMember.update({ where: { id: mine.id }, data: { hiddenAt: new Date() } });
  const io = getIo(req);
  if (io) {
    // my own sockets learn it's gone (sidebar removal + deselect), and get
    // evicted from the room server-side — no more live traffic leaks in
    io.to(`user:${meId}`).emit("channel:removed", { channelId });
    for (const sid of getUserSocketIds(meId)) io.sockets.sockets.get(sid)?.leave(channelId);
  }
  res.json({ ok: true });
});

// DELETE /api/channels/:channelId/members/:userId — leave (self, always
// allowed) or remove someone else (admins only)
router.delete("/:channelId/members/:userId", validate({ params: channelMemberParams }), async (req, res) => {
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
  // don't strand a group without any admin (nobody could add/mod/admin again
  // until the boot backfill runs)
  if (target.role === "ADMIN") {
    const [admins, members] = await Promise.all([
      prisma.channelMember.count({ where: { channelId, role: "ADMIN" } }),
      prisma.channelMember.count({ where: { channelId } }),
    ]);
    if (admins <= 1 && members > 1) {
      return res.status(400).json({ error: "Promote another admin before leaving." });
    }
  }
  await prisma.channelMember.delete({ where: { id: target.id } });
  const io = getIo(req);
  if (io) {
    io.to(`user:${userId}`).emit("channel:removed", { channelId });
    // pull every one of their sockets out of the room server-side — a
    // misbehaving client that ignores "channel:removed" stops receiving
    // live messages/typing/receipts right here
    for (const sid of getUserSocketIds(userId)) io.sockets.sockets.get(sid)?.leave(channelId);
  }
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
router.delete("/:channelId", validate({ params: channelParams }), async (req, res) => {
  const meId = req.user.id;
  const { channelId } = req.params;
  const channel = await prisma.channel.findUnique({
    where: { id: channelId },
    include: { members: { select: { userId: true, hiddenAt: true } } },
  });
  if (!channel) return res.status(404).json({ error: "Channel not found." });
  if (channel.isGroup) return res.status(400).json({ error: "Groups can't be deleted — leave instead." });
  const myRow = channel.members.find((m) => m.userId === meId);
  // a declined request is no longer "my" conversation — can't destroy it
  if (!myRow || myRow.hiddenAt) return res.status(403).json({ error: "Not a member." });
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
    // and evict everyone from the dead room (no live event should ever be
    // emitted for a deleted channel again)
    io.in(channelId).socketsLeave(channelId);
  }
  res.json({ ok: true });
});

// POST /api/channels/:channelId/admins — promote a member { userId } (admins only)
router.post("/:channelId/admins", validate({ params: channelParams, body: adminBody }), async (req, res) => {
  const meId = req.user.id;
  const { channelId } = req.params;
  const { userId } = req.body;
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
router.delete("/:channelId/admins/:userId", validate({ params: channelMemberParams }), async (req, res) => {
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
router.get("/:channelId/reports", validate({ params: channelParams }), async (req, res) => {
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
router.post("/:channelId/reports/:reportId/dismiss", validate({ params: channelReportParams }), async (req, res) => {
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
