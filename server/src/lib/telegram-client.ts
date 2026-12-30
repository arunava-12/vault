import { TelegramClient } from "teleproto";
import { StringSession } from "teleproto/sessions";

interface TelegramCredentials {
  apiId: number;
  apiHash: string;
}

function getTelegramCredentials(): TelegramCredentials {
  const apiId = Number(process.env.TELEGRAM_API_ID);
  const apiHash = process.env.TELEGRAM_API_HASH;

  if (!Number.isSafeInteger(apiId) || apiId <= 0) {
    throw new Error("Invalid Telegram API ID configuration");
  }

  if (!apiHash || apiHash.length !== 32) {
    throw new Error("Invalid Telegram API hash configuration");
  }

  return { apiId, apiHash };
}

export function createTelegramClient(sessionString = ""): TelegramClient {
  const { apiId, apiHash } = getTelegramCredentials();

  return new TelegramClient(
    new StringSession(sessionString),
    apiId,
    apiHash,
    {}
  );
}
