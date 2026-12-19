import { prisma } from "./prisma.js";

export async function viewerContext(meId) {
  const blocks = await prisma.userBlock.findMany({
    where: { OR: [{ blockerId: meId }, { blockedId: meId }] },
    select: { blockerId: true, blockedId: true },
  });
  return { meId, hidden: new Set(blocks.map((block) => block.blockerId === meId ? block.blockedId : block.blockerId)) };
}

export async function directConversationBlocked(db, userId, channelId) {
  return !!(await db.channelMember.findFirst({
    where: {
      channelId,
      userId: { not: userId },
      channel: { isGroup: false },
      user: {
        OR: [
          { blocking: { some: { blockedId: userId } } },
          { blockedBy: { some: { blockerId: userId } } },
        ],
      },
    },
    select: { id: true },
  }));
}

export function maskPresence(rows, ctx) {
  return rows.map((user) => {
    if (!user || user.id === ctx.meId || (!user.isPrivate && !ctx.hidden.has(user.id))) return user;
    return { ...user, status: null, lastSeen: null, presenceHidden: true };
  });
}

// Presence belongs to existing conversations only.
async function presenceAudience(userId) {
  const [members, ctx] = await Promise.all([
    prisma.channelMember.findMany({
      where: {
        hiddenAt: null,
        channel: { members: { some: { userId, hiddenAt: null } } },
      },
      distinct: ["userId"],
      select: { userId: true },
    }),
    viewerContext(userId),
  ]);
  return {
    contacts: new Set([userId, ...members.map((member) => member.userId)]),
    hidden: ctx.hidden,
  };
}

// Serialize per-user broadcasts and read the current privacy setting at publication time.
// A delayed connection setup must never undo a more recent privacy change.
const presencePublications = new Map();

export async function emitPresenceUpdate(io, userId, { blockedViewer } = {}) {
  if (!io || !userId) return;
  const previous = presencePublications.get(userId) ?? Promise.resolve();
  const publication = previous.then(async () => {
    try {
      const { contacts, hidden } = await presenceAudience(userId);
      const row = await prisma.user.findUnique({
        where: { id: userId },
        select: { status: true, lastSeen: true, isPrivate: true },
      });
      if (!row) return;

      const active = { userId, status: row.status ?? "OFFLINE",
        lastSeen: new Date(row.lastSeen ?? Date.now()).toISOString() };
      const masked = { userId, status: null, lastSeen: null };
      if (blockedViewer && hidden.has(blockedViewer)) {
        io.to(`user:${blockedViewer}`).emit("presence:update", masked);
      }
      for (const target of contacts) {
        if (hidden.has(target)) continue;
        const payload = row.isPrivate && target !== userId ? masked : active;
        io.to(`user:${target}`).emit("presence:update", payload);
      }
    } catch (e) {
      console.error("presence fan-out failed", e);
    }
  });
  presencePublications.set(userId, publication);
  try {
    await publication;
  } finally {
    if (presencePublications.get(userId) === publication) presencePublications.delete(userId);
  }
}
