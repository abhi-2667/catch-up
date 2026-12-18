import { Router } from "express";
import { prisma } from "../prisma.js";
import { authMiddleware } from "../middleware/auth.js";
import { validate, userParams } from "../validation.js";
import { emitPresenceUpdate } from "../social.js";

const router = Router();
router.use(authMiddleware);

const publicUser = { id: true, username: true, avatarUrl: true };

// GET /api/users/blocks — who I blocked, and who blocked me
router.get("/blocks", async (req, res) => {
  const meId = req.user.id;
  const rows = await prisma.userBlock.findMany({
    where: { OR: [{ blockerId: meId }, { blockedId: meId }] },
    include: { blocker: { select: publicUser }, blocked: { select: publicUser } },
    orderBy: { createdAt: "desc" },
  });
  res.json({
    blocking: rows.filter((r) => r.blockerId === meId).map((r) => r.blocked),
    blockedBy: rows.filter((r) => r.blockedId === meId).map((r) => r.blocker),
  });
});

async function changeBlock(meId, peerId, blocked) {
  return prisma.$transaction(async (tx) => {
    // Serialize the block with sends to the pair's existing DMs.
    const channels = await tx.$queryRaw`
      SELECT c."id" FROM "Channel" c
      WHERE NOT c."isGroup"
        AND EXISTS (SELECT 1 FROM "ChannelMember" m WHERE m."channelId" = c."id" AND m."userId" = ${meId})
        AND EXISTS (SELECT 1 FROM "ChannelMember" m WHERE m."channelId" = c."id" AND m."userId" = ${peerId})
      ORDER BY c."id" FOR NO KEY UPDATE OF c
    `;
    if (blocked) {
      await tx.userBlock.upsert({
        where: { blockerId_blockedId: { blockerId: meId, blockedId: peerId } },
        create: { blockerId: meId, blockedId: peerId },
        update: {},
      });
    } else {
      await tx.userBlock.deleteMany({ where: { blockerId: meId, blockedId: peerId } });
    }
    return channels;
  });
}

async function notifyChange(req, peerId, channels, blocked) {
  const io = req.app.get("io");
  if (!io) return;
  const meId = req.user.id;
  for (const [viewer, other] of [[meId, peerId], [peerId, meId]]) {
    if (blocked) io.to("user:" + viewer).emit("presence:update", { userId: other, status: null, lastSeen: null });
    for (const { id } of channels) io.to("user:" + viewer).emit("channel:updated", { channelId: id });
  }
  if (!blocked) {
    const users = await prisma.user.findMany({
      where: { id: { in: [meId, peerId] } },
      select: { id: true, status: true, lastSeen: true, isPrivate: true },
    });
    await Promise.all(users.map((user) => emitPresenceUpdate(io, user)));
  }
}

// PUT /api/users/:userId/block — idempotent block
router.put("/:userId/block", validate({ params: userParams }), async (req, res) => {
  const meId = req.user.id;
  const { userId } = req.params;
  if (userId === meId) return res.status(400).json({ error: "You can't block yourself." });
  const target = await prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
  if (!target) return res.status(404).json({ error: "User not found." });
  const channels = await changeBlock(meId, userId, true);
  await notifyChange(req, userId, channels, true);
  res.json({ ok: true });
});

// DELETE /api/users/:userId/block — unblock
router.delete("/:userId/block", validate({ params: userParams }), async (req, res) => {
  const channels = await changeBlock(req.user.id, req.params.userId, false);
  await notifyChange(req, req.params.userId, channels, false);
  res.json({ ok: true });
});

export default router;
