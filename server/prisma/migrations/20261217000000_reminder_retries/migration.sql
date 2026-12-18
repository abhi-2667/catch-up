ALTER TABLE "FollowUp"
  ADD COLUMN "reminderClaimId" TEXT,
  ADD COLUMN "reminderRetryAt" TIMESTAMP(3),
  ADD COLUMN "reminderAttempts" INTEGER NOT NULL DEFAULT 0;
