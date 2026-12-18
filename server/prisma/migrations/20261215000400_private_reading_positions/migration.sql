ALTER TABLE "ChannelMember" ADD COLUMN "readingMessageId" TEXT;
ALTER TABLE "ChannelMember" ADD CONSTRAINT "ChannelMember_readingMessageId_fkey"
  FOREIGN KEY ("readingMessageId") REFERENCES "Message"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "ChannelMember_readingMessageId_idx" ON "ChannelMember"("readingMessageId");
