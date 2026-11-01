import { Router } from "express";
import { prisma } from "../prisma.js";
import { authMiddleware } from "../middleware/auth.js";
import { validate, userParams } from "../validation.js";

const router = Router();
router.use(authMiddleware);

const publicUser = { id: true, username: true, status: true, lastSeen: true, avatarUrl: true };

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

// PUT /api/users/:userId/block — idempotent block
router.put("/:userId/block", validate({ params: userParams }), async (req, res) => {
  const meId = req.user.id;
  const { userId } = req.params;
  if (userId === meId) return res.status(400).json({ error: "You can't block yourself." });
  const target = await prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
  if (!target) return res.status(404).json({ error: "User not found." });
  await prisma.userBlock.upsert({
    where: { blockerId_blockedId: { blockerId: meId, blockedId: userId } },
    create: { blockerId: meId, blockedId: userId },
    update: {},
  });
  res.json({ ok: true });
});

// DELETE /api/users/:userId/block — unblock
router.delete("/:userId/block", validate({ params: userParams }), async (req, res) => {
  await prisma.userBlock.deleteMany({ where: { blockerId: req.user.id, blockedId: req.params.userId } });
  res.json({ ok: true });
});

export default router;
