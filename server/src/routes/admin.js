import { Router } from "express";
import path from "node:path";
import { prisma } from "../prisma.js";
import { authMiddleware } from "../middleware/auth.js";
import { validate, adminReportsQuery, adminReportParams } from "../validation.js";
import { deletedMessageData, messageInclude, notifyMessageDeleted } from "../messageDeletion.js";
import { notifyReportUpdated } from "../reportOps.js";
import { DURABLE_UPLOADS, durableUpload, resolveStoredUpload, UPLOAD_DIR } from "../uploads.js";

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
  const { status, cursor } = req.validatedQuery;
  const [reports, counts] = await Promise.all([prisma.messageReport.findMany({
    where: { status },
    include: {
      reporter: { select: { id: true, username: true } },
      reviewedBy: { select: { username: true } },
      message: {
        select: {
          id: true,
          content: true,
          isDeleted: true,
          createdAt: true,
          sender: { select: { id: true, username: true } },
          channel: { select: { id: true, name: true, isGroup: true } },
          attachment: { select: { name: true, mimeType: true, size: true } },
          poll: { select: { question: true } },
        },
      },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    ...(cursor && { cursor: { id: cursor }, skip: 1 }),
    take: 51,
  }), prisma.messageReport.groupBy({ by: ["status"], _count: { _all: true } })]);
  const page = reports.slice(0, 50);
  res.json({
    reports: page,
    nextCursor: reports.length > 50 ? page.at(-1).id : null,
    counts: Object.fromEntries(counts.map(({ status, _count }) => [status, _count._all])),
  });
});

// The report grants a server moderator access to that reported file only.
// Ordinary attachment authorization still requires conversation membership.
router.get("/reports/:reportId/attachment", requireAdmin, validate({ params: adminReportParams }), async (req, res) => {
  const report = await prisma.messageReport.findUnique({
    where: { id: req.params.reportId },
    select: { message: { select: { isDeleted: true, attachment: { select: { url: true, name: true } } } } },
  });
  const attachment = report?.message.isDeleted ? null : report?.message.attachment;
  const filename = attachment && await resolveStoredUpload(attachment.url);
  if (!filename) return res.status(404).json({ error: "Reported attachment not found." });
  res.setHeader("Cache-Control", "private, no-store");
  try {
    const file = await durableUpload(filename);
    if (file) return res.attachment(attachment.name).type(file.mimeType).send(file.data);
    if (DURABLE_UPLOADS) return res.sendStatus(404);
  } catch (error) {
    if (error.code === "UPLOAD_STORAGE_UNAVAILABLE") return res.status(503).json({ error: error.message });
    throw error;
  }
  res.download(path.resolve(UPLOAD_DIR, filename), attachment.name);
});

// POST /api/admin/reports/:reportId/dismiss — reviewed, nothing to do
router.post("/reports/:reportId/dismiss", requireAdmin, validate({ params: adminReportParams }), async (req, res) => {
  const id = req.params.reportId;
  await prisma.messageReport.updateMany({
    where: { id, status: "OPEN" },
    data: { status: "DISMISSED", reviewedAt: new Date(), reviewedById: req.user.id },
  });
  const found = await prisma.messageReport.findUnique({
    where: { id },
    include: { message: { select: { channelId: true } } },
  });
  if (!found) return res.status(404).json({ error: "Report not found." });
  const { message, ...report } = found;
  await notifyReportUpdated(req.app.get("io"), message.channelId, { reportId: id, action: "dismissed" });
  res.json({ report });
});

// Resolve every still-open report for a message in the deletion transaction.
router.post("/reports/:reportId/resolve", requireAdmin, validate({ params: adminReportParams }), async (req, res) => {
  const reportId = req.params.reportId;
  const result = await prisma.$transaction(async (tx) => {
    const candidate = await tx.messageReport.findUnique({ where: { id: reportId }, select: { messageId: true } });
    if (!candidate) return null;
    await tx.$queryRaw`SELECT "id" FROM "Message" WHERE "id" = ${candidate.messageId} FOR UPDATE`;
    await tx.$queryRaw`SELECT "id" FROM "MessageReport" WHERE "id" = ${reportId} FOR UPDATE`;
    const report = await tx.messageReport.findUnique({ where: { id: reportId } });
    if (!report) return null;
    if (report.status !== "OPEN") return { report };
    const existing = await tx.message.findUnique({ where: { id: candidate.messageId }, include: { attachment: true } });
    if (!existing) return null;
    const message = existing.isDeleted ? null : await tx.message.update({
      where: { id: existing.id }, data: deletedMessageData(), include: messageInclude,
    });
    await tx.messageReport.updateMany({
      where: { messageId: existing.id, status: "OPEN" },
      data: { status: "RESOLVED", reviewedAt: new Date(), reviewedById: req.user.id },
    });
    return { report: await tx.messageReport.findUnique({ where: { id: reportId } }), existing, message };
  });
  if (!result) return res.status(404).json({ error: "Report not found." });
  if (result.report.status !== "RESOLVED") return res.status(409).json({ error: "This report has already been dismissed." });
  if (result.existing) {
    if (result.message) {
      await notifyMessageDeleted(req.app.get("io"), result.existing, result.message, req.user.id);
    }
    await notifyReportUpdated(req.app.get("io"), result.existing.channelId, {
      reportId,
      action: "resolved",
    });
  }
  res.json({ report: result.report });
});

export default router;
