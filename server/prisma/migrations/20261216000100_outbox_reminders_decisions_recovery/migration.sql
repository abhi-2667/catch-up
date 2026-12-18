ALTER TABLE "User" ADD COLUMN "emailVerifiedAt" TIMESTAMP(3);

CREATE TABLE "AccountLink" (
    "userId" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "digest" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AccountLink_pkey" PRIMARY KEY ("userId", "purpose"),
    CONSTRAINT "AccountLink_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "AccountLink_digest_key" ON "AccountLink"("digest");

ALTER TABLE "Message" ADD COLUMN "decisionAt" TIMESTAMP(3), ADD COLUMN "decisionById" TEXT;
ALTER TABLE "Message" ADD CONSTRAINT "Message_decisionById_fkey" FOREIGN KEY ("decisionById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "Message_channelId_decisionAt_idx" ON "Message"("channelId", "decisionAt");

ALTER TABLE "FollowUp" ADD COLUMN "remindAt" TIMESTAMP(3), ADD COLUMN "remindedAt" TIMESTAMP(3);
CREATE INDEX "FollowUp_pending_reminder_idx" ON "FollowUp"("remindAt") WHERE "remindAt" IS NOT NULL AND "remindedAt" IS NULL AND "completedAt" IS NULL;
