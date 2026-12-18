import { Router } from "express";
import { z } from "zod";
import { prisma } from "../prisma.js";
import { authMiddleware } from "../middleware/auth.js";
import { validate } from "../validation.js";
import { decisionMembership, decisionSelect } from "../decisionOps.js";

const router = Router();
router.use(authMiddleware);
const LIMIT = 12;
const week = 7 * 24 * 60 * 60 * 1000;
const query = z.object({ day: z.iso.date().refine((value) => !value.startsWith("0000")) });

router.get("/", validate({ query }), async (req, res) => {
  const userId = req.user.id;
  const today = new Date(req.validatedQuery.day + "T00:00:00Z");
  const nextWeek = new Date(today.getTime() + week);
  const now = new Date();
  const deadline = new Date(now.getTime() + week);
  const recent = new Date(now.getTime() - week);
  const member = {
    members: { some: { userId, hiddenAt: null } },
    OR: [{ isGroup: true }, { members: { some: { userId, acceptedAt: { not: null } } } }],
  };
  const decisionWhere = { channel: decisionMembership(userId), decisionAt: { not: null }, isDeleted: false };
  const [reading, followUps, assigned, decisions] = await Promise.all([
    prisma.$queryRaw`
      SELECT c."id" AS "channelId",
        COALESCE(c."name", peer."username", 'Direct message') AS name,
        CASE WHEN saved."id" IS NOT NULL AND c."lastMessageSequence" > saved."sequence" THEN 'reading' ELSE 'unread' END AS kind,
        CASE WHEN saved."id" IS NOT NULL AND c."lastMessageSequence" > saved."sequence" THEN saved."id" ELSE unread."id" END AS "messageId",
        CASE WHEN saved."id" IS NOT NULL AND c."lastMessageSequence" > saved."sequence"
          THEN c."lastMessageSequence" - saved."sequence" ELSE unread.amount END::integer AS count
      FROM "ChannelMember" member
      JOIN "Channel" c ON c."id" = member."channelId"
      LEFT JOIN "Message" saved ON saved."id" = member."readingMessageId"
        AND saved."channelId" = c."id" AND NOT saved."isDeleted"
      LEFT JOIN LATERAL (
        SELECT u."username" FROM "ChannelMember" cm JOIN "User" u ON u."id" = cm."userId"
        WHERE NOT c."isGroup" AND cm."channelId" = c."id" AND cm."userId" <> ${userId}
        LIMIT 1
      ) peer ON true
      LEFT JOIN LATERAL (
        SELECT m."id", COUNT(*) OVER ()::integer AS amount
        FROM "Message" m WHERE m."channelId" = c."id" AND m."senderId" <> ${userId} AND NOT m."isDeleted"
          AND (saved."id" IS NULL OR c."lastMessageSequence" <= saved."sequence")
          AND NOT EXISTS (SELECT 1 FROM "MessageReceipt" r WHERE r."messageId" = m."id" AND r."userId" = ${userId})
        ORDER BY m."sequence" LIMIT 1
      ) unread ON true
      WHERE member."userId" = ${userId} AND member."hiddenAt" IS NULL AND NOT member."archived"
        AND (c."isGroup" OR member."acceptedAt" IS NOT NULL)
        AND ((saved."id" IS NOT NULL AND c."lastMessageSequence" > saved."sequence") OR unread."id" IS NOT NULL)
      ORDER BY (saved."id" IS NOT NULL AND c."lastMessageSequence" > saved."sequence") DESC,
        count DESC, c."id" DESC LIMIT ${LIMIT}
    `,
    prisma.followUp.findMany({
      where: { ownerId: userId, channel: member, completedAt: null,
        OR: [{ dueOn: { lte: nextWeek } }, { remindAt: { lte: deadline } }] },
      orderBy: [{ dueOn: { sort: "asc", nulls: "last" } }, { remindAt: { sort: "asc", nulls: "last" } }, { id: "desc" }],
      select: { id: true, channelId: true, body: true, dueOn: true, remindAt: true,
        channel: { select: { name: true, isGroup: true, members: { where: { userId: { not: userId } }, take: 1, select: { user: { select: { username: true } } } } } } },
      take: LIMIT,
    }),
    prisma.message.findMany({
      where: { ...decisionWhere, decisionOwnerId: userId, decisionCompletedAt: null },
      orderBy: [{ decisionDueOn: { sort: "asc", nulls: "last" } }, { decisionAt: "desc" }, { id: "desc" }],
      select: { ...decisionSelect, channel: { select: { name: true } } },
      take: LIMIT,
    }),
    prisma.message.findMany({
      where: { ...decisionWhere, decisionAt: { gte: recent },
        OR: [{ decisionOwnerId: null }, { decisionOwnerId: { not: userId } }, { decisionCompletedAt: { not: null } }] },
      orderBy: [{ decisionAt: "desc" }, { id: "desc" }],
      select: { ...decisionSelect, channel: { select: { name: true } } },
      take: LIMIT,
    }),
  ]);
  const followUpRows = followUps.map(({ channel, ...note }) => ({
    ...note, dueOn: note.dueOn?.toISOString().slice(0, 10) ?? null,
    channelName: channel.isGroup ? channel.name : channel.members[0]?.user.username ?? "Direct message",
  }));
  res.json({ reading, followUps: followUpRows, assigned, decisions, day: req.validatedQuery.day, limit: LIMIT });
});

export default router;
