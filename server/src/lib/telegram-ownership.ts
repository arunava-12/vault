import { prisma } from "../plugins/prisma";

export class TelegramResourceOwnershipError extends Error {
  constructor() {
    super("One or more Telegram messages are not owned by this user");
    this.name = "TelegramResourceOwnershipError";
  }
}

export async function assertOwnedTelegramMessages(
  userId: string,
  messageIds: number[],
): Promise<void> {
  const ids = [...new Set(messageIds)];

  if (ids.some((id) => !Number.isSafeInteger(id) || id <= 0)) {
    throw new Error("Invalid Telegram message IDs");
  }

  if (ids.length === 0) return;

  const ownedUploads = await prisma.telegramUpload.findMany({
    where: {
      userId,
      status: "COMPLETED",
      telegramMessageId: {
        in: ids.map((id) => BigInt(id)),
      },
    },
    select: {
      telegramMessageId: true,
    },
  });

  const ownedIds = new Set(
    ownedUploads
      .map((upload) => upload.telegramMessageId)
      .filter((id): id is bigint => id !== null)
      .map((id) => id.toString()),
  );

  if (ids.some((id) => !ownedIds.has(id.toString()))) {
    throw new TelegramResourceOwnershipError();
  }
}