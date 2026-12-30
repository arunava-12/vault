import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
} from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const KEY_VERSION = 1;
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

interface EncryptedTelegramSession {
  encryptedData: string;
  iv: string;
  authTag: string;
  keyVersion: number;
}

function getEncryptionKey(): Buffer {
  const encodedKey = process.env.TELEGRAM_SESSION_KEY;

  if (!encodedKey) {
    throw new Error("Telegram session encryption key is not configured");
  }

  const key = Buffer.from(encodedKey, "base64");

  if (key.length !== 32) {
    throw new Error("Telegram session encryption key must be 32 bytes");
  }

  return key;
}

function createAAD(userId: string, accountId: string): Buffer {
  return Buffer.from(
    `vault:telegram-session:v${KEY_VERSION}:${userId}:${accountId}`,
    "utf8"
  );
}

export function encryptTelegramSession(
  session: string,
  userId: string,
  accountId: string
): EncryptedTelegramSession {
  if (!session || !userId || !accountId) {
    throw new Error("Session and account identifiers are required");
  }

  const key = getEncryptionKey();
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, key, iv);

  cipher.setAAD(createAAD(userId, accountId));

  const encrypted = Buffer.concat([
    cipher.update(session, "utf8"),
    cipher.final(),
  ]);

  const authTag = cipher.getAuthTag();

  return {
    encryptedData: encrypted.toString("base64"),
    iv: iv.toString("base64"),
    authTag: authTag.toString("base64"),
    keyVersion: KEY_VERSION,
  };
}

export function decryptTelegramSession(
  encrypted: EncryptedTelegramSession,
  userId: string,
  accountId: string
): string {
  if (encrypted.keyVersion !== KEY_VERSION) {
    throw new Error("Unsupported Telegram session key version");
  }

  const key = getEncryptionKey();
  const iv = Buffer.from(encrypted.iv, "base64");
  const authTag = Buffer.from(encrypted.authTag, "base64");
  const ciphertext = Buffer.from(encrypted.encryptedData, "base64");

  if (iv.length !== IV_LENGTH || authTag.length !== AUTH_TAG_LENGTH) {
    throw new Error("Invalid encrypted Telegram session format");
  }

  const decipher = createDecipheriv(ALGORITHM, key, iv);

  decipher.setAAD(createAAD(userId, accountId));
  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]);

  return decrypted.toString("utf8");
}
