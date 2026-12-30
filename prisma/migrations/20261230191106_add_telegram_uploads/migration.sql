-- CreateTable
CREATE TABLE "TelegramUpload" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "fileId" TEXT NOT NULL,
    "totalParts" INTEGER NOT NULL,
    "fileName" TEXT NOT NULL,
    "isBig" BOOLEAN NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'UPLOADING',
    "telegramMessageId" BIGINT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TelegramUpload_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TelegramUpload_userId_status_idx" ON "TelegramUpload"("userId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "TelegramUpload_userId_fileId_key" ON "TelegramUpload"("userId", "fileId");

-- AddForeignKey
ALTER TABLE "TelegramUpload" ADD CONSTRAINT "TelegramUpload_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
