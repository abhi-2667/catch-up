import { Router } from "express";
import { prisma } from "../prisma.js";
import { authMiddleware } from "../middleware/auth.js";
import {
  viewerContext,
  visibleWhere,
  maskPresence,
  relationBetween,
  healDMForFollower,
  emitFollowUpdate,
} from "../social.js";
import { validate, userSearchQuery, profileParams, userParams } from "../validation.js";

const router = Router();
router.use(authMiddleware);

// Public-facing person shape: NO email (Instagram exposes handles, not
// addresses) — presence fields are present but masked per-viewer below.
const personSelect = {
  id: true,
  username: true,
  avatarUrl: true,
  isPrivate: true,
  status: true,
  lastSeen: true,
  statusEmoji: true,
  statusText: true,
  statusClearAt: true,
};

function getIo(req) {
  try {
    return req.app.get("io");
  } catch {
    return null;
  }
}

// Shared discovery scaffolding: visible people, my rooms (for the mutual
// count), and the people I already share a DM with (excluded from
// "people you may know" — you already know them).
async function discoveryContext(meId) {
  const ctx = await viewerContext(meId);
  const myChannels = await prisma.channelMember.findMany({
    where: { userId: meId },
    select: { channelId: true, channel: { select: { isGroup: true } } },
  });
  const groupIds = myChannels.filter((m) => m.channel.isGroup).map((m) => m.channelId);
  const dmIds = myChannels.filter((m) => !m.channel.isGroup).map((m) => m.channelId);
  const [dmPeers, mutualRows] = await Promise.all([
    dmIds.length
      ? prisma.channelMember.findMany({ where: { channelId: { in: dmIds }, userId: { not: meId } }, select: { userId: true } })
      : [],
    groupIds.length
      ? prisma.channelMember.groupBy({
          by: ["userId"],
          where: { channelId: { in: groupIds }, userId: { not: meId } },
          _count: { _all: true },
        })
      : [],
  ]);
  return {
    ctx,
    dmPeerIds: new Set(dmPeers.map((r) => r.userId)),
    mutuals: new Map(mutualRows.map((r) => [r.userId, r._count._all])),
  };
}

function enrich(ctx, mutuals, u) {
  return {
    ...u,
    mutuals: mutuals.get(u.id) ?? 0,
    iFollow: ctx.iFollow.get(u.id) ?? "none",
    theyFollow: ctx.theyFollow.get(u.id) ?? "none",
  };
}

// GET /api/users/search?q=@handle — handle search for the New conversation
// modal. Empty q returns a ranked default page. Ranking: shared rooms first,
// then people who follow you, then people you follow — public accounts and
// private ones you're connected to only, email never included.
router.get("/search", validate({ query: userSearchQuery }), async (req, res) => {
  const meId = req.user.id;
  // schema: trimmed, leading @ removed, capped at 100 chars
  const { q } = req.validatedQuery;
  const { ctx, mutuals } = await discoveryContext(meId);
  const rows = await prisma.user.findMany({ where: visibleWhere(ctx), select: personSelect });
  const score = (u) =>
    u.mutuals * 10 +
    (u.theyFollow === "accepted" ? 6 : u.theyFollow === "pending" ? 3 : 0) +
    (u.iFollow === "accepted" ? 1 : 0);
  const users = rows
    .map((u) => enrich(ctx, mutuals, u))
    .filter((u) => !q || u.username.toLowerCase().includes(q))
    .sort((a, b) => score(b) - score(a) || a.username.localeCompare(b.username))
    .slice(0, q ? 30 : 8);
  res.json({ users: maskPresence(users, ctx) });
});

// GET /api/users/suggested — "People you may know": users sharing at least
// one room with you, minus people you already chat with or already follow.
router.get("/suggested", async (req, res) => {
  const meId = req.user.id;
  const { ctx, dmPeerIds, mutuals } = await discoveryContext(meId);
  const rows = await prisma.user.findMany({ where: visibleWhere(ctx), select: personSelect });
  const users = rows
    .map((u) => enrich(ctx, mutuals, u))
    .filter(
      (u) =>
        u.mutuals >= 1 &&
        !dmPeerIds.has(u.id) &&
        u.iFollow === "none" // already following → not a suggestion
    )
    .sort(
      (a, b) =>
        b.mutuals - a.mutuals ||
        (b.theyFollow === "accepted" ? 1 : 0) - (a.theyFollow === "accepted" ? 1 : 0) ||
        a.username.localeCompare(b.username)
    )
    .slice(0, 5);
  res.json({ users: maskPresence(users, ctx) });
});

// GET /api/users/follow-requests — incoming pending follows (private
// accounts), newest first, for the "Follow requests" section.
router.get("/follow-requests", async (req, res) => {
  const meId = req.user.id;
  const ctx = await viewerContext(meId);
  const edges = await prisma.follow.findMany({
    where: { followingId: meId, status: "pending" },
    include: { follower: { select: personSelect } },
    orderBy: { createdAt: "desc" },
    take: 20,
  });
  const users = edges.map((e) => ({ ...e.follower, requestedAt: e.createdAt }));
  res.json({ users: maskPresence(users, ctx) });
});

// GET /api/users/:userId/profile — profile card data by id OR @handle
// (the shareable /u/:username deep link resolves here). Private accounts
// stay viewable (Instagram shows the profile with a Follow button) — only
// presence is masked, and blocks read as "not found" in both directions.
router.get("/:userId/profile", validate({ params: profileParams }), async (req, res) => {
  const meId = req.user.id;
  const key = req.params.userId; // id or handle, already normalized
  let target = await prisma.user.findUnique({ where: { id: key }, select: personSelect });
  if (!target) target = await prisma.user.findFirst({ where: { username: key }, select: personSelect });
  if (!target) return res.status(404).json({ error: "User not found." });
  const ctx = await viewerContext(meId);
  if (ctx.hidden.has(target.id)) return res.status(404).json({ error: "User not found." });
  const [followers, following, relation] = await Promise.all([
    prisma.follow.count({ where: { followingId: target.id, status: "accepted" } }),
    prisma.follow.count({ where: { followerId: target.id, status: "accepted" } }),
    relationBetween(meId, target.id),
  ]);
  const [masked] = maskPresence([target], ctx);
  res.json({ user: masked, counts: { followers, following }, relation });
});

async function meUsername(meId) {
  const me = await prisma.user.findUnique({ where: { id: meId }, select: { username: true } });
  return me?.username ?? "Someone";
}

// PUT /api/users/:userId/follow — follow. Public accounts accept instantly;
// private accounts hold a pending request until they accept or decline.
router.put("/:userId/follow", validate({ params: userParams }), async (req, res) => {
  const meId = req.user.id;
  const targetId = req.params.userId;
  if (targetId === meId) return res.status(400).json({ error: "You can't follow yourself." });
  const target = await prisma.user.findUnique({ where: { id: targetId }, select: { id: true, username: true, isPrivate: true } });
  if (!target) return res.status(404).json({ error: "User not found." });
  const block = await prisma.userBlock.findFirst({
    where: { OR: [{ blockerId: meId, blockedId: targetId }, { blockerId: targetId, blockedId: meId }] },
  });
  if (block) {
    return res.status(403).json({
      error: block.blockerId === meId ? "You blocked this user." : "You can't follow this user.",
    });
  }
  const io = getIo(req);
  let edge = await prisma.follow.findUnique({
    where: { followerId_followingId: { followerId: meId, followingId: targetId } },
  });
  let state;
  if (edge) {
    // re-following someone who since went public upgrades a stale request
    if (edge.status === "pending" && !target.isPrivate) {
      edge = await prisma.follow.update({ where: { id: edge.id }, data: { status: "accepted" } });
      await healDMForFollower(io, meId, targetId);
    }
    state = edge.status;
  } else {
    state = target.isPrivate ? "pending" : "accepted";
    await prisma.follow.create({ data: { followerId: meId, followingId: targetId, status: state } });
    if (state === "accepted") await healDMForFollower(io, meId, targetId);
  }
  emitFollowUpdate(io, {
    actorId: meId,
    actorUsername: await meUsername(meId),
    targetId,
    state,
  });
  res.json({ relation: await relationBetween(meId, targetId) });
});

// DELETE /api/users/:userId/follow — unfollow. Never touches accepted DMs
// (conversations you already accepted stay accepted).
router.delete("/:userId/follow", validate({ params: userParams }), async (req, res) => {
  const meId = req.user.id;
  const targetId = req.params.userId;
  if (targetId === meId) return res.status(400).json({ error: "You can't unfollow yourself." });
  await prisma.follow.deleteMany({ where: { followerId: meId, followingId: targetId } });
  emitFollowUpdate(getIo(req), {
    actorId: meId,
    actorUsername: await meUsername(meId),
    targetId,
    state: "unfollowed",
  });
  res.json({ relation: await relationBetween(meId, targetId) });
});

// POST /api/users/:userId/follow/accept — I'm private; :userId asked to
// follow me. Their side of any pair DM heals with the accepted edge (they
// follow me → my messages land in their inbox from now on).
router.post("/:userId/follow/accept", validate({ params: userParams }), async (req, res) => {
  const meId = req.user.id;
  const requesterId = req.params.userId;
  const edge = await prisma.follow.findUnique({
    where: { followerId_followingId: { followerId: requesterId, followingId: meId } },
    include: { follower: { select: { username: true } } },
  });
  if (!edge) return res.status(404).json({ error: "No follow request." });
  if (edge.status === "accepted") return res.json({ relation: await relationBetween(meId, requesterId) });
  await prisma.follow.update({ where: { id: edge.id }, data: { status: "accepted" } });
  const io = getIo(req);
  await healDMForFollower(io, requesterId, meId);
  emitFollowUpdate(io, {
    actorId: requesterId,
    actorUsername: edge.follower?.username ?? "Someone",
    targetId: meId,
    state: "accepted",
  });
  res.json({ relation: await relationBetween(meId, requesterId) });
});

// POST /api/users/:userId/follow/decline — reject (or remove) someone's
// follow of me. Idempotent.
router.post("/:userId/follow/decline", validate({ params: userParams }), async (req, res) => {
  const meId = req.user.id;
  const requesterId = req.params.userId;
  const edge = await prisma.follow.findUnique({
    where: { followerId_followingId: { followerId: requesterId, followingId: meId } },
    include: { follower: { select: { username: true } } },
  });
  if (!edge) return res.json({ relation: await relationBetween(meId, requesterId) });
  await prisma.follow.deleteMany({ where: { followerId: requesterId, followingId: meId } });
  emitFollowUpdate(getIo(req), {
    actorId: requesterId,
    actorUsername: edge.follower?.username ?? "Someone",
    targetId: meId,
    state: "declined",
  });
  res.json({ relation: await relationBetween(meId, requesterId) });
});

// GET /api/users/:userId/followers | /following — profile lists. Private
// accounts only expose them to accepted followers.
async function followList(req, res, direction) {
  const meId = req.user.id;
  const targetId = req.params.userId;
  const target = await prisma.user.findUnique({ where: { id: targetId }, select: { id: true, isPrivate: true } });
  if (!target) return res.status(404).json({ error: "User not found." });
  const ctx = await viewerContext(meId);
  if (ctx.hidden.has(target.id)) return res.status(404).json({ error: "User not found." });
  if (target.isPrivate && !ctx.accepted.has(target.id)) {
    return res.status(403).json({ error: "This account is private." });
  }
  const edges = await prisma.follow.findMany({
    where: direction === "followers" ? { followingId: targetId, status: "accepted" } : { followerId: targetId, status: "accepted" },
    include: { follower: { select: personSelect }, following: { select: personSelect } },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  const rows = edges.map((e) => (direction === "followers" ? e.follower : e.following));
  res.json({ users: maskPresence(rows, ctx) });
}

router.get("/:userId/followers", validate({ params: userParams }), (req, res) => followList(req, res, "followers"));
router.get("/:userId/following", validate({ params: userParams }), (req, res) => followList(req, res, "following"));

export default router;
