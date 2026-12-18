BEGIN;

ALTER TABLE "Channel" ADD COLUMN "lastMessageSequence" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Message" ADD COLUMN "clientId" TEXT, ADD COLUMN "sequence" INTEGER;

WITH ordered AS (
  SELECT "id", ROW_NUMBER() OVER (PARTITION BY "channelId" ORDER BY "createdAt", "id") AS sequence
  FROM "Message"
)
UPDATE "Message" AS message SET "sequence" = ordered.sequence
FROM ordered WHERE message."id" = ordered."id";

UPDATE "Channel" AS channel SET "lastMessageSequence" = counters.sequence
FROM (
  SELECT "channelId", MAX("sequence") AS sequence FROM "Message" GROUP BY "channelId"
) AS counters WHERE channel."id" = counters."channelId";

ALTER TABLE "Message" ALTER COLUMN "sequence" SET NOT NULL;
CREATE UNIQUE INDEX "Message_senderId_clientId_key" ON "Message"("senderId", "clientId");
CREATE UNIQUE INDEX "Message_channelId_sequence_key" ON "Message"("channelId", "sequence");
DROP INDEX "Message_channelId_createdAt_idx";
CREATE INDEX "Message_channelId_createdAt_id_idx" ON "Message"("channelId", "createdAt", "id");

COMMIT;
