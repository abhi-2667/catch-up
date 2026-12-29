import { Router } from "express";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "../prisma.js";
import { authMiddleware } from "../middleware/auth.js";
import { refreshFullyRead, grantHistoryReceipts } from "../receipts.js";
import { deliverToChannel, getUserSocketIds } from "../fanout.js";
import { resolveStoredUpload, ownsUpload } from "../uploads.js";
import { pollInclude } from "../messageOps.js";
import { decisionSelect } from "../decisionOps.js";
import { notifyReportUpdated } from "../reportOps.js";
import { viewerContext, maskPresence } from "../social.js";
import {
  validate,
  id,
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
};

// `maskMap` (viewer-specific) carries presence-filtered copies of member
// rows with hidden activity masked.
// `isRequest` marks the DMs still sitting in MY message requests: accepted
// only once I create, reply to, or accept the request.
function channelDTO(c, meId, maskMap) {
  const others = c.members.filter((m) => m.userId !== meId);
  const mine = c.members.find((m) => m.userId === meId);
  const lastMessage = c.messages?.[0] ?? null;
  const masked = (u) => (maskMap && u ? maskMap.users.get(u.id) ?? u : u);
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
    directBlocked: !c.isGroup && others.some((member) => maskMap?.hidden.has(member.userId)),
    onlyAdminsCanAdd: c.onlyAdminsCanAdd ?? false,
    muted: mine?.muted ?? false,
    archived: mine?.archived ?? false,
    imageUrl: c.imageUrl ?? null,
    mentions: 0, // unread "mentions you" count — filled in by the list route
    latestSequence: c.lastMessageSequence ?? 0,
    pins: 0, // pinned-message count — filled in by the list route
    createdAt: c.createdAt,
    peer,
    members: c.members.map((m) => ({ ...masked(m.user), role: m.role })),
    lastMessage,
  };
}

const readingMessageSelect = { id: true, sequence: true, isDeleted: true };

function readingPoint(message) {
  return message && !message.isDeleted ? { messageId: message.id, sequence: message.sequence } : null;
}

// Presence mask for a batch of member rows: one block query per call,
// then channelDTO applies it per user id.
async function maskMapFor(meId, userRows) {
  const ctx = await viewerContext(meId);
  return { users: new Map(maskPresence(userRows ?? [], ctx).map((u) => [u.id, u])), hidden: ctx.hidden };
}

async function myMembership(meId, channelId) {
  return prisma.channelMember.findUnique({ where: { userId_channelId: { userId: meId, channelId } } });
}

async function loadInboxChannels(meId, idsToLoad) {
  if (idsToLoad?.length === 0) return [];
  const memberships = await prisma.channelMember.findMany({
    where: { userId: meId, hiddenAt: null, ...(idsToLoad && { channelId: { in: idsToLoad } }) },
    include: {
      readingMessage: { select: readingMessageSelect },
      channel: {
        include: {
          members: { include: { user: { select: memberUserSelect } } },
          messages: { orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 1, include: { sender: { select: { id: true, username: true, avatarUrl: true } }, reactions: { include: { user: { select: { id: true, username: true } } } }, attachment: true, poll: pollInclude } },
        },
      },
    },
  });
  const channels = memberships.map((m) => m.channel);
  const membershipByChannel = new Map(memberships.map((member) => [member.channelId, member]));
  const ids = channels.map((channel) => channel.id);
  if (ids.length === 0) return [];

  // Count and anchor come from the same snapshot so a concurrent receipt
  // cannot make the anchor disappear after the inbox has counted it.
  const [unreadRows, mentionRows, pinRows] = await Promise.all([
    prisma.$queryRaw`
      SELECT DISTINCT ON (m."channelId") m."channelId", m."id" AS "firstUnreadId",
        (COUNT(*) OVER (PARTITION BY m."channelId"))::integer AS "unread"
      FROM "Message" m
      WHERE m."channelId" IN (${Prisma.join(ids)}) AND m."senderId" <> ${meId}
        AND NOT EXISTS (
          SELECT 1 FROM "MessageReceipt" receipt
          WHERE receipt."messageId" = m."id" AND receipt."userId" = ${meId}
        )
      ORDER BY m."channelId", m."sequence"
    `,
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
  const unreadBy = new Map(unreadRows.map((row) => [row.channelId, row]));
  const mentionBy = new Map();
  for (const { message } of mentionRows) {
    if (message) mentionBy.set(message.channelId, (mentionBy.get(message.channelId) ?? 0) + 1);
  }
  const pinsBy = new Map(pinRows.map((row) => [row.channelId, row._count._all]));
  // Presence mask for every member across my whole list — one block
  // query for all channels at once (never N+1 per channel).
  const maskMap = await maskMapFor(meId, channels.flatMap((c) => c.members.map((m) => m.user)));
  return channels.map((c) => {
    const unread = unreadBy.get(c.id);
    return {
      ...channelDTO(c, meId, maskMap),
      unread: unread?.unread ?? 0,
      mentions: mentionBy.get(c.id) ?? 0,
      pins: pinsBy.get(c.id) ?? 0,
      firstUnreadId: unread?.firstUnreadId ?? null,
      readingPoint: readingPoint(membershipByChannel.get(c.id)?.readingMessage),
    };
  });
}

const inboxCursor = z.string().max(512).transform((encoded, context) => {
  try {
    return z.object({ at: z.iso.datetime(), id }).parse(JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")));
  } catch {
    context.addIssue({ code: "custom", message: "Invalid inbox cursor." });
    return z.NEVER;
  }
});
const inboxQuery = z.object({
  limit: z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(1).max(50)).optional(),
  cursor: inboxCursor.optional(),
  view: z.enum(["all", "dms", "groups", "archived"]).default("all"),
  q: z.string().trim().max(120).optional(),
  attention: z.literal("1").optional(),
}).refine(({ limit, cursor, view, q }) => limit !== undefined || (!cursor && view === "all" && !q), "An inbox page size is required.");

// Keep the original full-list contract for existing API callers. The app
// supplies a limit and hydrates only memberships belonging to that page.
router.get("/", validate({ query: inboxQuery }), async (req, res) => {
  const meId = req.user.id;
  const { limit, cursor, view, q, attention } = req.validatedQuery;
  if (limit === undefined) {
    const channels = await loadInboxChannels(meId);
    channels.sort((a, b) =>
      new Date(b.lastMessage?.createdAt ?? b.createdAt) - new Date(a.lastMessage?.createdAt ?? a.createdAt)
    );
    return res.json({ channels });
  }

  const filter = {
    all: q ? Prisma.empty : Prisma.sql`AND NOT m."archived"`,
    groups: Prisma.sql`AND c."isGroup" AND NOT m."archived"`,
    dms: Prisma.sql`AND NOT c."isGroup" AND NOT m."archived"`,
    archived: Prisma.sql`AND m."archived"`,
  }[view];
  const rows = await prisma.$queryRaw`
    SELECT c."id", COALESCE(latest."createdAt", c."createdAt") AS activity
    FROM "ChannelMember" m
    JOIN "Channel" c ON c."id" = m."channelId"
    LEFT JOIN LATERAL (
      SELECT msg."createdAt" ${q ? Prisma.sql`, msg."content"` : Prisma.empty}
      FROM "Message" msg WHERE msg."channelId" = c."id"
      ORDER BY msg."createdAt" DESC, msg."id" DESC LIMIT 1
    ) latest ON true
    WHERE m."userId" = ${meId} AND m."hiddenAt" IS NULL
      ${filter}
      ${q ? Prisma.sql`AND (
        strpos(lower(coalesce(c."name", '')), lower(${q})) > 0
        OR strpos(lower(coalesce(latest."content", '')), lower(${q})) > 0
        OR (NOT c."isGroup" AND EXISTS (
          SELECT 1 FROM "ChannelMember" peer
          JOIN "User" u ON u."id" = peer."userId"
          WHERE peer."channelId" = c."id" AND peer."userId" <> ${meId}
            AND strpos(lower(u."username"), lower(${q})) > 0
        ))
      )` : Prisma.empty}
      ${cursor ? Prisma.sql`AND (COALESCE(latest."createdAt", c."createdAt"), c."id") < (${cursor.at}::timestamp, ${cursor.id})` : Prisma.empty}
    ORDER BY activity DESC, c."id" DESC
    LIMIT ${limit + 1}
  `;
  const page = rows.slice(0, limit);
  const tail = page.at(-1);
  const nextCursor = rows.length > limit
    ? Buffer.from(JSON.stringify({ at: tail.activity.toISOString(), id: tail.id })).toString("base64url")
    : null;
  const attentionIds = [];
  if (attention && !cursor && view === "all" && !q) {
    const where = { userId: meId, hiddenAt: null, archived: false };
    const select = { channelId: true };
    const orderBy = [{ createdAt: "desc" }, { channelId: "desc" }];
    const [requests, readingSpots] = await Promise.all([
      prisma.channelMember.findMany({ where: { ...where, acceptedAt: null, channel: { isGroup: false } }, select, orderBy, take: 12 }),
      prisma.channelMember.findMany({ where: { ...where, readingMessage: { isDeleted: false } }, select, orderBy, take: 12 }),
    ]);
    attentionIds.push(...new Set([...requests, ...readingSpots].map(({ channelId }) => channelId)));
  }
  const pageIds = page.map(({ id }) => id);
  const channels = await loadInboxChannels(meId, [...new Set([...pageIds, ...attentionIds])]);
  const byId = new Map(channels.map((channel) => [channel.id, channel]));
  res.json({
    channels: pageIds.map((id) => byId.get(id)).filter(Boolean),
    attention: attentionIds.map((id) => byId.get(id)).filter(Boolean),
    nextCursor,
  });
});

router.get("/:channelId", validate({ params: channelParams }), async (req, res) => {
  const [channel] = await loadInboxChannels(req.user.id, [req.params.channelId]);
  if (!channel) return res.status(404).json({ error: "Conversation not found." });
  res.json({ channel });
});

// The checkpoint lives on the viewer’s membership and is sent to their devices only.
router.put("/:channelId/reading-point", validate({
  params: channelParams,
  body: z.object({ messageId: id.nullable() }),
}), async (req, res) => {
  const { channelId } = req.params;
  const { messageId } = req.body;
  const userId = req.user.id;
  const membership = {
    userId, channelId, hiddenAt: null,
    OR: [{ acceptedAt: { not: null } }, { channel: { isGroup: true } }],
  };
  if (!(await prisma.channelMember.findFirst({ where: membership, select: { id: true } }))) {
    return res.status(404).json({ error: "Conversation not found." });
  }

  const message = messageId ? await prisma.message.findFirst({
    where: { id: messageId, channelId, isDeleted: false },
    select: readingMessageSelect,
  }) : null;
  if (messageId && !message) return res.status(404).json({ error: "That message is unavailable." });

  const updated = await prisma.channelMember.updateMany({
    where: { ...membership, ...(messageId ? { channel: { messages: { some: { id: messageId, isDeleted: false } } } } : {}) },
    data: { readingMessageId: messageId },
  }).catch((error) => {
    if (error.code === "P2003") return { count: 0 };
    throw error;
  });
  if (updated.count !== 1) return res.status(404).json({ error: "The reading spot is unavailable." });

  const point = readingPoint(message);
  req.app.get("io")?.to("user:" + userId).emit("reading:updated", { channelId, readingPoint: point });
  res.json({ readingPoint: point });
});

// POST /api/channels/dm — get-or-create 1:1 channel.
router.post("/dm", validate({ body: dmBody }), async (req, res) => {
  const meId = req.user.id;
  const { userId, groupId } = req.body;
  if (userId === meId) return res.status(400).json({ error: "Invalid peer." });
  if (groupId) {
    const group = await prisma.channel.findFirst({
      where: {
        id: groupId, isGroup: true, members: { some: { userId: meId, hiddenAt: null } },
        AND: [{ members: { some: { userId, role: "ADMIN", hiddenAt: null } } }],
      },
      select: { id: true },
    });
    if (!group) return res.status(403).json({ error: "Choose a current admin of a group you belong to." });
  }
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
            { userId },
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
  notifyNewChannel(req, created.id, created.members.map((member) => member.userId));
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
  if (await hasBlockedInvite(meId, ids.filter((id) => id !== meId))) {
    return res.status(403).json({ error: "One or more people can’t be added to this group." });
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
  notifyNewChannel(req, created.id, ids);
  res.status(201).json({ channel: { ...channelDTO(created, meId, maskMap), unread: 0 } });
});

function getIo(req) {
  try {
    return req.app.get("io");
  } catch {
    return null;
  }
}

function notifyNewChannel(req, channelId, userIds) {
  const io = getIo(req);
  if (!io) return;
  for (const id of userIds) io.to(`user:${id}`).emit("channel:new", { channelId });
}

async function hasBlockedInvite(actorId, invitees) {
  if (!invitees.length) return false;
  return !!await prisma.userBlock.findFirst({
    where: {
      OR: [
        { blockerId: actorId, blockedId: { in: invitees } },
        { blockedId: actorId, blockerId: { in: invitees } },
      ],
    },
    select: { id: true },
  });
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
      const filename = await resolveStoredUpload(raw);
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
  if (await hasBlockedInvite(meId, fresh)) {
    return res.status(403).json({ error: "One or more people can’t be added to this group." });
  }
  const added = (await prisma.channelMember.createManyAndReturn({
    data: fresh.map((userId) => ({ userId, channelId, acceptedAt: new Date() })),
    skipDuplicates: true,
    select: { userId: true },
  })).map((member) => member.userId);
  if (!added.length) return res.status(409).json({ error: "Everyone is already in the group." });
  // newcomers get receipts for existing history (they weren't here — nothing
  // should show unread for them) without disturbing anyone's Seen state:
  // every old message keeps/gains full coverage, never loses it
  try {
    await grantHistoryReceipts(channelId, added);
  } catch (e) {
    console.error("joiner receipt backfill failed", e);
  }
  const channel = await loadDTO(channelId, meId);
  const io = getIo(req);
  await deliverToChannel(io, channelId, "channel:updated", { channel });
  // nudge the added members so their lists refresh even mid-session
  notifyNewChannel(req, channelId, added);
  res.status(201).json({ channel, added });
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
// restores the thread on that member’s side.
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
  const removed = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Channel" WHERE "id" = ${channelId} FOR NO KEY UPDATE`;
    const mine = await tx.channelMember.findUnique({ where: { userId_channelId: { userId: meId, channelId } } });
    if (!mine || (userId !== meId && mine.role !== "ADMIN")) return { status: 403, error: "Only admins can remove members." };
    const target = await tx.channelMember.findUnique({ where: { userId_channelId: { userId, channelId } } });
    if (!target) return { status: 404, error: "Not a member." };
    if (target.role === "ADMIN") {
      const admins = await tx.channelMember.count({ where: { channelId, role: "ADMIN" } });
      const members = await tx.channelMember.count({ where: { channelId } });
      if (admins <= 1 && members > 1) return { status: 400, error: "Promote another admin before leaving." };
    }
    const affectedDecisions = await tx.message.findMany({
      where: { channelId, decisionOwnerId: userId, decisionAt: { not: null }, isDeleted: false },
      select: { id: true },
    });
    await tx.channelMember.delete({ where: { id: target.id } });
    await tx.message.updateMany({
      where: { channelId, decisionOwnerId: userId },
      data: { decisionOwnerId: null },
    });
    return { ok: true, affectedDecisionIds: affectedDecisions.map((message) => message.id) };
  });
  if (removed.error) return res.status(removed.status).json({ error: removed.error });
  const io = getIo(req);
  if (io) {
    io.to(`user:${userId}`).emit("channel:removed", { channelId });
    // pull every one of their sockets out of the room server-side — a
    // misbehaving client that ignores "channel:removed" stops receiving
    // live messages/typing/receipts right here
    for (const sid of getUserSocketIds(userId)) io.sockets.sockets.get(sid)?.leave(channelId);
  }
  if (io && removed.affectedDecisionIds?.length) {
    const decisions = await prisma.message.findMany({
      where: { id: { in: removed.affectedDecisionIds } },
      select: decisionSelect,
    });
    for (const decision of decisions) {
      await deliverToChannel(io, channelId, "message:decision", decision);
    }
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

// Older clients may still offer whole-conversation deletion. Retire that
// operation so either participant can archive without destroying shared history.
router.delete("/:channelId", validate({ params: channelParams }), (_req, res) =>
  res.status(410).json({ error: "Conversation deletion is no longer available. Archive or leave the conversation." })
);

// POST /api/channels/:channelId/admins — promote a member { userId } (admins only)
router.post("/:channelId/admins", validate({ params: channelParams, body: adminBody }), async (req, res) => {
  const meId = req.user.id;
  const { channelId } = req.params;
  const { userId } = req.body;
  const gate = await requireGroupMember(meId, channelId);
  if (gate.error) return res.status(gate.error).json({ error: "Not allowed." });
  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Channel" WHERE "id" = ${channelId} FOR NO KEY UPDATE`;
    const mine = await tx.channelMember.findUnique({ where: { userId_channelId: { userId: meId, channelId } } });
    if (mine?.role !== "ADMIN") return { status: 403, error: "Only admins can do this." };
    const target = await tx.channelMember.findUnique({ where: { userId_channelId: { userId, channelId } } });
    if (!target) return { status: 404, error: "Not a member." };
    await tx.channelMember.update({ where: { id: target.id }, data: { role: "ADMIN" } });
    return { ok: true };
  });
  if (result.error) return res.status(result.status).json({ error: result.error });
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
  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Channel" WHERE "id" = ${channelId} FOR NO KEY UPDATE`;
    const mine = await tx.channelMember.findUnique({ where: { userId_channelId: { userId: meId, channelId } } });
    if (mine?.role !== "ADMIN") return { status: 403, error: "Only admins can do this." };
    const target = await tx.channelMember.findUnique({ where: { userId_channelId: { userId, channelId } } });
    if (!target) return { status: 404, error: "Not a member." };
    const adminCount = await tx.channelMember.count({ where: { channelId, role: "ADMIN" } });
    if (target.role === "ADMIN" && adminCount <= 1) return { status: 400, error: "A group needs at least one admin." };
    await tx.channelMember.update({ where: { id: target.id }, data: { role: "MEMBER" } });
    return { ok: true };
  });
  if (result.error) return res.status(result.status).json({ error: result.error });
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
          attachment: { select: { name: true, mimeType: true, size: true } },
          poll: { select: { question: true } },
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
  await prisma.messageReport.updateMany({
    where: { id: report.id, status: "OPEN" },
    data: { status: "DISMISSED", reviewedAt: new Date(), reviewedById: meId },
  });
  const updated = await prisma.messageReport.findUnique({ where: { id: report.id } });
  await notifyReportUpdated(getIo(req), channelId, { reportId: report.id, action: "dismissed" });
  res.json({ report: updated });
});

export default router;
