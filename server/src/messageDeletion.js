import { prisma } from "./prisma.js";
import { pollInclude } from "./messageOps.js";
import { removeUploadFile } from "./uploads.js";
import { deliverToChannel } from "./fanout.js";
import { notifyReportUpdated } from "./reportOps.js";

export const messageInclude = {
  sender: { select: { id: true, username: true, avatarUrl: true } },
  reactions: { include: { user: { select: { id: true, username: true } } } },
  attachment: true,
  pinner: { select: { id: true, username: true, avatarUrl: true } },
  poll: pollInclude,
  // quote-reply: the quoted message travels with the reply
  replyTo: {
    select: {
      id: true,
      content: true,
      senderId: true,
      createdAt: true,
      isDeleted: true,
      sender: { select: { id: true, username: true } },
      attachment: { select: { name: true } },
      poll: { select: { question: true } },
    },
  },
};

export function deletedMessageData() {
  return {
    isDeleted: true, content: "", updatedAt: new Date(),
    pinnedAt: null, pinnedById: null,
    decisionAt: null, decisionById: null, decisionOwnerId: null, decisionDueOn: null, decisionCompletedAt: null, decisionOutcome: null,
  };
}

export async function notifyMessageDeleted(io, existing, updated, actorId = null) {
  if (existing.attachment) await removeUploadFile(existing.attachment.url).catch((error) => {
    console.error("Message attachment cleanup failed:", error.message);
  });
  const payload = { id: updated.id, channelId: updated.channelId, message: updated };
  await deliverToChannel(io, updated.channelId, "message_deleted", payload);
  if (existing.pinnedAt) {
    const pins = await prisma.message.count({ where: { channelId: updated.channelId, pinnedAt: { not: null } } });
    await deliverToChannel(io, updated.channelId, "message:pin", {
      channelId: updated.channelId, messageId: updated.id, pinned: false, message: updated, pins,
    });
  }
  // Deleting a reported message settles every still-open report on it, so
  // reviewers never see a dead report lingering in their queue.
  try {
    const resolved = await prisma.messageReport.updateMany({
      where: { messageId: updated.id, status: "OPEN" },
      data: {
        status: "RESOLVED",
        reviewedAt: new Date(),
        ...(actorId ? { reviewedById: actorId } : {}),
      },
    });
    if (resolved.count > 0) {
      await notifyReportUpdated(io, updated.channelId, {
        reportResolved: true,
        messageId: updated.id,
      });
    }
  } catch (error) {
    console.error("Report cleanup on message deletion failed", error);
  }
  return payload;
}
