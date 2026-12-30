/*
  Warnings:

  - A unique constraint covering the columns `[randomId]` on the table `TelegramUpload` will be added. If there are existing duplicate values, this will fail.

*/
-- AlterTable
ALTER TABLE "TelegramUpload" ADD COLUMN     "randomId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "TelegramUpload_randomId_key" ON "TelegramUpload"("randomId");
