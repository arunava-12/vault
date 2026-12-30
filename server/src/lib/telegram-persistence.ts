import type { Api } from "teleproto";
import { prisma } from "../plugins/prisma";
import {
  encryptTelegramSession,
  decryptTelegramSession,
} from "./telegram-crypto";

export async function persistTelegramAccount(
  userId: string,
  telegramUser: Api.User,
  sessionString: string,
  phone: string
) {
  if (!userId || !sessionString || !phone) {
    throw new Error("Required Telegram account information is missing");
  }

  const telegramUserId = BigInt(telegramUser.id.toString());

  return prisma.$transaction(async (tx) => {
    const account = await tx.telegramAccount.upsert({
      where: { userId },
      create: {
        userId,
        telegramUserId,
        phone,
        username: telegramUser.username ?? null,
        firstName: telegramUser.firstName ?? null,
      },
      update: {
        telegramUserId,
        phone,
        username: telegramUser.username ?? null,
        firstName: telegramUser.firstName ?? null,
      },
    });

    const encrypted = encryptTelegramSession(
      sessionString,
      userId,
      account.id
    );

    await tx.telegramSession.upsert({
      where: { accountId: account.id },
      create: {
        accountId: account.id,
        encryptedData: encrypted.encryptedData,
        iv: encrypted.iv,
        authTag: encrypted.authTag,
        keyVersion: encrypted.keyVersion,
      },
      update: {
        encryptedData: encrypted.encryptedData,
        iv: encrypted.iv,
        authTag: encrypted.authTag,
        keyVersion: encrypted.keyVersion,
      },
    });

    return {
      id: account.id,
      phone: account.phone,
      username: account.username,
      firstName: account.firstName,
      connectedAt: account.connectedAt,
    };
  });
}

// Retrieve safe Telegram account metadata for a Vault user.
export async function getTelegramAccount(userId: string) {
  if (!userId) {
    throw new Error("User ID is required");
  }

  return prisma.telegramAccount.findUnique({
    where: { userId },
    select: {
      id: true,
      phone: true,
      username: true,
      firstName: true,
      connectedAt: true,
    },
  });
}

// Retrieve and decrypt the Telegram session belonging to a Vault user.
export async function getTelegramSession(userId: string) {
  if (!userId) {
    throw new Error("User ID is required");
  }

  const account = await prisma.telegramAccount.findUnique({
    where: { userId },
    include: {
      session: true,
    },
  });

  if (!account || !account.session) {
    return null;
  }

  const sessionString = decryptTelegramSession(
    {
      encryptedData: account.session.encryptedData,
      iv: account.session.iv,
      authTag: account.session.authTag,
      keyVersion: account.session.keyVersion,
    },
    userId,
    account.id
  );

  return {
    account: {
      id: account.id,
      phone: account.phone,
      username: account.username,
      firstName: account.firstName,
      connectedAt: account.connectedAt,
    },
    sessionString,
  };
}

// Delete a user's Telegram account and its associated encrypted session.
export async function deleteTelegramAccount(userId: string) {
  if (!userId) {
    throw new Error("User ID is required");
  }

  await prisma.telegramAccount.deleteMany({
    where: { userId },
  });
}