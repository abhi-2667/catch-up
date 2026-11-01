// Instagram-style social graph helpers, shared by the REST routes and the
// socket layer so discovery, presence privacy and the DM-request rule are
// enforced from ONE place.
//
// The core rule the whole feature hangs on:
//   a DM membership is "accepted" (normal inbox chat) for a member iff they
//   have accepted the conversation — set when they create it, reply to it,
//   accept the request, or follow the other person. Until then the thread
//   lives in their Message requests; declining hides it entirely.
import { prisma } from "./prisma.js";

// What viewer meId is allowed to SEE: blocked ids (either direction), anyone
// with a follow edge in either direction (any status — "connected" enough to
// show up in discovery), the accepted subset (which unlocks presence for
// private accounts), plus both directions' edge statuses for UI chips.
export async function viewerContext(meId) {
  const [blocks, follows] = await Promise.all([
    prisma.userBlock.findMany({
      where: { OR: [{ blockerId: meId }, { blockedId: meId }] },
      select: { blockerId: true, blockedId: true },
    }),
    prisma.follow.findMany({
      where: { OR: [{ followerId: meId }, { followingId: meId }] },
      select: { followerId: true, followingId: true, status: true },
    }),
  ]);
  const hidden = new Set();
  for (const b of blocks) hidden.add(b.blockerId === meId ? b.blockedId : b.blockerId);
  const related = new Set(); // any edge either way (pending counts — you know them)
  const accepted = new Set(); // accepted edge either way (presence unlock)
  const iFollow = new Map(); // otherId -> my edge status toward them
  const theyFollow = new Map(); // otherId -> their edge status toward me
  for (const f of follows) {
    if (f.followerId === meId) {
      related.add(f.followingId);
      iFollow.set(f.followingId, f.status);
      if (f.status === "accepted") accepted.add(f.followingId);
    } else {
      related.add(f.followerId);
      theyFollow.set(f.followerId, f.status);
      if (f.status === "accepted") accepted.add(f.followerId);
    }
  }
  return { meId, hidden, related, accepted, iFollow, theyFollow };
}

// Discovery visibility: everyone public, plus any private account I have a
// follow edge with (either direction, pending or accepted). Blocked ids are
// always invisible.
export function visibleWhere(ctx) {
  return {
    id: { not: ctx.meId, notIn: [...ctx.hidden] },
    OR: [{ isPrivate: false }, { id: { in: [...ctx.related] } }],
  };
}

// Presence privacy: a private account's status/last-seen/custom status is
// visible only to accepted followers (and to people it follows). Rows are
// zeroed out for everyone else — the client renders them as offline.
// Rows without `isPrivate` selected are treated as public (fail-open only
// where presence isn't sensitive; call sites include the flag).
export function maskPresence(rows, ctx) {
  return rows.map((u) => {
    if (!u || u.id === ctx.meId || u.isPrivate !== true || ctx.accepted.has(u.id)) return u;
    return { ...u, status: null, lastSeen: null, statusEmoji: null, statusText: null, statusClearAt: null, presenceHidden: true };
  });
}

// The two-directional follow state between me and another user.
export async function relationBetween(meId, targetId) {
  const [mine, theirs] = await Promise.all([
    prisma.follow.findUnique({ where: { followerId_followingId: { followerId: meId, followingId: targetId } } }),
    prisma.follow.findUnique({ where: { followerId_followingId: { followerId: targetId, followingId: meId } } }),
  ]);
  return { iFollow: mine?.status ?? "none", theyFollow: theirs?.status ?? "none" };
}

// Instagram's "following back moves their thread into your inbox": an
// accepted follow from X re-opens (un-hides) and accepts X's side of the
// pair DM, so their sidebar bucket flips request -> chat live.
export async function healDMForFollower(io, followerId, followingId) {
  try {
    const dm = await prisma.channel.findFirst({
      where: {
        isGroup: false,
        members: { some: { userId: followerId } },
        AND: [{ members: { some: { userId: followingId } } }],
      },
      select: {
        id: true,
        members: { where: { userId: followerId }, select: { id: true, acceptedAt: true, hiddenAt: true } },
      },
    });
    const mine = dm?.members?.[0];
    if (!dm || !mine || (mine.acceptedAt && !mine.hiddenAt)) return false;
    await prisma.channelMember.update({
      where: { id: mine.id },
      data: { acceptedAt: new Date(), hiddenAt: null },
    });
    if (io) io.to(`user:${followerId}`).emit("channel:new", { channelId: dm.id });
    return true;
  } catch (e) {
    console.error("follow DM heal failed", e);
    return false;
  }
}

// Presence fan-out with privacy: a public account's beats go to everyone
// (current behavior); a private account's beats go only to itself, its
// accepted followers, and the people it follows. One rule, one place.
export async function emitPresenceUpdate(io, row) {
  if (!io || !row?.id) return;
  const payload = {
    userId: row.id,
    status: row.status ?? "OFFLINE",
    lastSeen: new Date(row.lastSeen ?? Date.now()).toISOString(),
    ...(row.statusEmoji !== undefined || row.statusText !== undefined
      ? {
          statusEmoji: row.statusEmoji ?? null,
          statusText: row.statusText ?? null,
          statusClearAt: row.statusClearAt ? new Date(row.statusClearAt).toISOString() : null,
        }
      : {}),
  };
  try {
    if (row.isPrivate !== true) {
      io.emit("presence:update", payload);
      return;
    }
    const edges = await prisma.follow.findMany({
      where: { status: "accepted", OR: [{ followerId: row.id }, { followingId: row.id }] },
      select: { followerId: true, followingId: true },
    });
    const targets = new Set([row.id]);
    for (const e of edges) {
      targets.add(e.followerId);
      targets.add(e.followingId);
    }
    for (const id of targets) io.to(`user:${id}`).emit("presence:update", payload);
  } catch (e) {
    console.error("presence fan-out failed", e);
  }
}

// The "you just went private" beat: the world must see the masked version
// immediately (their cached online dot can't linger), while followers and
// following get the real one. Emit masked globally first, then scoped real —
// the inner circle always ends up with truthful values.
export async function emitPresenceScopeChange(io, row) {
  if (!io || !row?.id || row.isPrivate !== true) return;
  io.emit("presence:update", {
    userId: row.id,
    status: null,
    lastSeen: null,
    statusEmoji: null,
    statusText: null,
    statusClearAt: null,
  });
  await emitPresenceUpdate(io, row);
}

// Follow events fan out to both participants' personal rooms (each client
// decides locally whether to toast — only incoming follows notify).
export function emitFollowUpdate(io, payload) {
  if (!io || !payload?.actorId) return;
  io.to(`user:${payload.actorId}`).to(`user:${payload.targetId}`).emit("follow:updated", payload);
}
