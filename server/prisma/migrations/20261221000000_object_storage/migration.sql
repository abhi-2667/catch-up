ALTER TABLE "Upload" ADD COLUMN "objectKey" TEXT, ADD COLUMN "objectReadyAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "Upload_objectKey_key" ON "Upload"("objectKey");
