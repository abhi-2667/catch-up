import { randomUUID } from "node:crypto";
import { prisma } from "./prisma.js";
import { pushConfigured, sendFollowUpReminder } from "./push.js";

const POLL_MS = 15_000;
const LEASE_MS = 90_000;
const MAX_BACKOFF_MS = 60 * 60 * 1000;

export async function deliverDueReminders({ now = new Date(), deliver = sendFollowUpReminder } = {}) {
  const due = {
    remindAt: { lte: now },
    remindedAt: null,
    completedAt: null,
    OR: [{ reminderRetryAt: null }, { reminderRetryAt: { lte: now } }],
  };
  const notes = await prisma.$queryRaw`
    SELECT f."id", f."ownerId", f."remindAt", f."reminderAttempts"
    FROM "FollowUp" f
    JOIN "Channel" c ON c."id" = f."channelId"
    JOIN "ChannelMember" m ON m."channelId" = c."id" AND m."userId" = f."ownerId"
    WHERE f."remindAt" <= ${now.toISOString()}::timestamp AND f."remindedAt" IS NULL AND f."completedAt" IS NULL
      AND (f."reminderRetryAt" IS NULL OR f."reminderRetryAt" <= ${now.toISOString()}::timestamp)
      AND m."hiddenAt" IS NULL AND (c."isGroup" OR m."acceptedAt" IS NOT NULL)
    ORDER BY f."remindAt", f."id"
    LIMIT 50
  `;

  await Promise.all(notes.map(async ({ id, ownerId, remindAt, reminderAttempts }) => {
    const eligible = {
      members: { some: { userId: ownerId, hiddenAt: null } },
      OR: [{ isGroup: true }, { members: { some: { userId: ownerId, acceptedAt: { not: null } } } }],
    };
    const reminderClaimId = randomUUID();
    const claim = await prisma.followUp.updateMany({
      where: { ...due, id, remindAt, reminderAttempts, channel: eligible },
      data: {
        reminderClaimId,
        reminderRetryAt: new Date(now.getTime() + LEASE_MS),
        reminderAttempts: { increment: 1 },
      },
    });
    if (!claim.count) return;

    const owned = { id, reminderClaimId };
    let result;
    try {
      await deliver(ownerId, id);
      result = { remindedAt: now, reminderRetryAt: null };
    } catch {
      const delay = Math.min(POLL_MS * 2 ** Math.min(reminderAttempts, 8), MAX_BACKOFF_MS);
      result = { reminderRetryAt: new Date(now.getTime() + delay) };
    }
    await prisma.followUp.updateMany({
      where: owned,
      data: { ...result, reminderClaimId: null },
    });
  }));
}

export function startReminderDelivery() {
  if (!pushConfigured()) return () => {};
  let running = false;
  async function dispatch() {
    if (running) return;
    running = true;
    try {
      await deliverDueReminders();
    } catch (error) {
      console.error("Follow-up reminder dispatch failed:", error.message);
    } finally {
      running = false;
    }
  }
  const timer = setInterval(dispatch, POLL_MS);
  timer.unref();
  void dispatch();
  return () => clearInterval(timer);
}
