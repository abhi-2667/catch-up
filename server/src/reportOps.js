import { prisma } from "./prisma.js";

// Live nudge for everyone who can review a report: the channel's group admins
// (for groups) plus server-wide moderators. Clients refetch their report list
// on this event, so a new report or a deletion shows up without a refresh.
export async function notifyReportUpdated(io, channelId, payload = {}) {
  if (!io || !channelId) return;
  try {
    const [channel, admins] = await Promise.all([
      prisma.channel.findUnique({
        where: { id: channelId },
        select: {
          isGroup: true,
          members: {
            where: { role: "ADMIN", hiddenAt: null },
            select: { userId: true },
          },
        },
      }),
      prisma.user.findMany({ where: { isAdmin: true }, select: { id: true } }),
    ]);
    const userIds = new Set(admins.map((user) => user.id));
    if (channel?.isGroup) {
      for (const member of channel.members) userIds.add(member.userId);
    }
    const event = { channelId, ...payload };
    for (const id of userIds) io.to(`user:${id}`).emit("report:updated", event);
  } catch (error) {
    // Notification fan-out must never fail the report action itself.
    console.error("report:updated fan-out failed", error);
  }
}
