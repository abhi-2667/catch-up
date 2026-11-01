import { Router } from "express";
import { prisma } from "../prisma.js";
import { authMiddleware } from "../middleware/auth.js";
import { validate, adminReportsQuery, adminReportParams } from "../validation.js";

const router = Router();
router.use(authMiddleware);

// server-wide admins only (group-level reports live in channels.js)
async function requireAdmin(req, res, next) {
  const me = await prisma.user.findUnique({ where: { id: req.user.id }, select: { isAdmin: true } });
  if (!me?.isAdmin) return res.status(403).json({ error: "Admins only." });
  next();
}

// GET /api/admin/reports?status=OPEN — every report across all channels
router.get("/reports", requireAdmin, validate({ query: adminReportsQuery }), async (req, res) => {
  // schema normalizes anything that isn't DISMISSED to OPEN
  const { status } = req.validatedQuery;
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
router.post("/reports/:reportId/dismiss", requireAdmin, validate({ params: adminReportParams }), async (req, res) => {
  const existing = await prisma.messageReport.findUnique({ where: { id: req.params.reportId } });
  if (!existing) return res.status(404).json({ error: "Report not found." });
  const report = await prisma.messageReport.update({
    where: { id: existing.id },
    data: { status: "DISMISSED" },
  });
  res.json({ report });
});

export default router;
