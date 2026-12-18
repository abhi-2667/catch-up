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

export async function emitPresenceUpdate(io, row) {
  if (!io || !row?.id) return;
  try {
    const { contacts, hidden } = await presenceAudience(row.id);
    const active = { userId: row.id, status: row.status ?? "OFFLINE",
      lastSeen: new Date(row.lastSeen ?? Date.now()).toISOString() };
    const masked = { userId: row.id, status: null, lastSeen: null };
    for (const target of contacts) {
      if (hidden.has(target)) continue;
      const payload = row.isPrivate && target !== row.id ? masked : active;
      io.to(`user:${target}`).emit("presence:update", payload);
    }
  } catch (e) {
    console.error("presence fan-out failed", e);
  }
}
