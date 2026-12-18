ALTER TABLE "Message"
  ADD COLUMN "decisionOwnerId" TEXT,
  ADD COLUMN "decisionDueOn" DATE,
  ADD COLUMN "decisionCompletedAt" TIMESTAMP(3);
ALTER TABLE "Message" ADD CONSTRAINT "Message_decisionOwnerId_fkey" FOREIGN KEY ("decisionOwnerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "Message_decisionOwnerId_decisionCompletedAt_decisionDueOn_idx" ON "Message"("decisionOwnerId", "decisionCompletedAt", "decisionDueOn");

ALTER TABLE "MessageReport"
  ADD COLUMN "reviewedAt" TIMESTAMP(3),
  ADD COLUMN "reviewedById" TEXT;
ALTER TABLE "MessageReport" ADD CONSTRAINT "MessageReport_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "MessageReport_status_createdAt_id_idx" ON "MessageReport"("status", "createdAt", "id");
