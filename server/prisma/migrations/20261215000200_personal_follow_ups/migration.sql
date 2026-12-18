CREATE TABLE "FollowUp" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "messageId" TEXT,
    "body" TEXT NOT NULL,
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "FollowUp_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "FollowUp_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "FollowUp_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "Channel"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "FollowUp_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "FollowUp_ownerId_createdAt_id_idx" ON "FollowUp"("ownerId", "createdAt", "id");
CREATE INDEX "FollowUp_ownerId_channelId_createdAt_id_idx" ON "FollowUp"("ownerId", "channelId", "createdAt", "id");
CREATE INDEX "FollowUp_channelId_idx" ON "FollowUp"("channelId");
CREATE INDEX "FollowUp_messageId_idx" ON "FollowUp"("messageId");

CREATE INDEX "User_username_lower_idx" ON "User" (LOWER("username"));
