import { Router } from "express";
import { z } from "zod";
import { prisma } from "../prisma.js";
import { authMiddleware } from "../middleware/auth.js";
import { id, validate } from "../validation.js";

const router = Router();
router.use(authMiddleware);

const bodyText = z.string().trim().min(1, "Enter a follow-up.").max(500);
const listQuery = z.object({ channelId: id.optional() });
const noteParams = z.object({ noteId: id });
// Calendar dates have no time zone. Prisma uses UTC midnight to carry DATE values.
const dueOnDate = z.iso.date()
  .refine((value) => !value.startsWith("0000"), "Enter a valid due date.")
  .transform((value) => new Date(value + "T00:00:00Z"))
  .nullable()
  .optional();
const reminderTime = z.iso.datetime().transform((value) => new Date(value)).nullable().optional();
const createBody = z.object({ id: z.uuid(), channelId: id, messageId: id.optional(), body: bodyText, dueOn: dueOnDate, remindAt: reminderTime });
const updateBody = z.object({ body: bodyText.optional(), done: z.boolean().optional(), dueOn: dueOnDate, remindAt: reminderTime })
  .refine(({ body, done, dueOn, remindAt }) => body !== undefined || done !== undefined ||
    dueOn !== undefined || remindAt !== undefined, "Enter a change.");

function memberScope(ownerId) {
  return {
    members: { some: { userId: ownerId, hiddenAt: null } },
    OR: [{ isGroup: true }, { members: { some: { userId: ownerId, acceptedAt: { not: null } } } }],
  };
}

function ownerScope(ownerId) {
  return { ownerId, channel: memberScope(ownerId) };
}

const select = {
  id: true, channelId: true, messageId: true, body: true, dueOn: true, remindAt: true, completedAt: true, createdAt: true,
  message: { select: { isDeleted: true, content: true, attachment: { select: { name: true } }, poll: { select: { question: true } } } },
};

function serialize({ message, dueOn, ...note }) {
  return {
    ...note,
    dueOn: dueOn?.toISOString().slice(0, 10) ?? null,
    messageId: message && !message.isDeleted ? note.messageId : null,
    sourcePreview: message && !message.isDeleted ? (message.content || message.attachment?.name || message.poll?.question || "").slice(0, 160) : null,
  };
}

router.get("/", validate({ query: listQuery }), async (req, res) => {
  const notes = await prisma.followUp.findMany({
    where: { ...ownerScope(req.user.id), channelId: req.validatedQuery.channelId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select,
  });
  res.json({ notes: notes.map(serialize) });
});

router.get("/reminders", async (req, res) => {
  const notes = await prisma.followUp.findMany({
    where: { ...ownerScope(req.user.id), completedAt: null, remindAt: { lte: new Date() } },
    orderBy: [{ remindAt: "asc" }, { id: "asc" }], take: 25, select,
  });
  res.json({ notes: notes.map(serialize) });
});

router.post("/", validate({ body: createBody }), async (req, res) => {
  const { id: noteId, channelId, messageId, body, dueOn, remindAt } = req.body;
  const ownerId = req.user.id;
  const channel = await prisma.channel.findFirst({
    where: { id: channelId, ...memberScope(ownerId) },
    select: { id: true },
  });
  if (!channel) return res.status(404).json({ error: "Conversation not found." });
  const replay = () => prisma.followUp.findFirst({ where: { id: noteId, ownerId, channelId }, select });
  const existing = await replay();
  if (existing) return res.json({ note: serialize(existing) });

  if (messageId && !(await prisma.message.findFirst({
    where: { id: messageId, channelId, isDeleted: false },
    select: { id: true },
  }))) return res.status(404).json({ error: "Original message is unavailable." });

  try {
    const note = await prisma.followUp.create({ data: { id: noteId, channelId, ownerId, messageId, body, dueOn, remindAt }, select });
    res.status(201).json({ note: serialize(note) });
  } catch (error) {
    if (error.code === "P2002") {
      const note = await replay();
      if (note) return res.json({ note: serialize(note) });
      return res.status(409).json({ error: "That follow-up ID is already in use." });
    }
    if (error.code === "P2003") return res.status(404).json({ error: "Conversation or original message is unavailable." });
    throw error;
  }
});

router.patch("/:noteId", validate({ params: noteParams, body: updateBody }), async (req, res) => {
  const { body, done, dueOn, remindAt } = req.body;
  try {
    const note = await prisma.followUp.update({
      where: { id: req.params.noteId, ...ownerScope(req.user.id) },
      data: {
        body, dueOn, remindAt,
        ...(remindAt !== undefined && { remindedAt: null, reminderClaimId: null, reminderRetryAt: null, reminderAttempts: 0 }),
        completedAt: done === undefined ? undefined : done ? new Date() : null,
      },
      select,
    });
    res.json({ note: serialize(note) });
  } catch (error) {
    if (error.code !== "P2025") throw error;
    res.status(404).json({ error: "Follow-up not found." });
  }
});

router.delete("/:noteId", validate({ params: noteParams }), async (req, res) => {
  const { count } = await prisma.followUp.deleteMany({ where: { id: req.params.noteId, ...ownerScope(req.user.id) } });
  if (!count) return res.status(404).json({ error: "Follow-up not found." });
  res.json({ ok: true });
});

export default router;
