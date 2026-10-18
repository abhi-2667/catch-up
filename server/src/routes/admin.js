import { Router } from "express";
import { prisma } from "../prisma.js";
import { authMiddleware } from "../middleware/auth.js";

const router = Router();
router.use(authMiddleware);

// server-wide admins only (group-level reports live in channels.js)
async function requireAdmin(req, res, next) {
  const me = await prisma.user.findUnique({ where: { id: req.user.id }, select: { isAdmin: true } });
  if (!me?.isAdmin) return res.status(403).json({ error: "Admins only." });
  next();
}

// GET /api/admin/reports?status=OPEN — every report across all channels
router.get("/reports", requireAdmin, async (req, res) => {
  const status = req.query.status === "DISMISSED" ? "DISMISSED" : "OPEN";
  const reports = await prisma.messageReport.findMany({
    where: { status },
    include: {
      reporter: { select: { id: true, username: true } },
      message: {
        select: {
          id: true,
          content: true,
          isDeleted: true,
          createdAt: true,
          sender: { select: { id: true, username: true } },
          channel: { select: { id: true, name: true, isGroup: true } },
        },
      },
    },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  res.json({ reports });
});

// POST /api/admin/reports/:reportId/dismiss — reviewed, nothing to do
router.post("/reports/:reportId/dismiss", requireAdmin, async (req, res) => {
  const report = await prisma.messageReport.update({
    where: { id: req.params.reportId },
    data: { status: "DISMISSED" },
  });
  res.json({ report });
});

export default router;
