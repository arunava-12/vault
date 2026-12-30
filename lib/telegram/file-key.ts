import { newRawFileKey } from "@/lib/crypto/file-crypto";
import {
  openWithPassword,
  sealWithPassword,
} from "@/lib/vault/vault";
import { apiRequest } from "@/lib/api/client";

const PREFIX = "vault-key:v1:";

const NOTE =
  "\n\n🔐 vault encryption key (password-protected). Don't delete this message: without it your encrypted files can't be opened on a new device.";

interface FileKeyResponse {
  record: string | null;
}

interface FileKeySaveResponse {
  saved: boolean;
  updated: boolean;
}

async function encode(
  password: string,
  fileKey: string,
): Promise<string> {
  const encrypted = await sealWithPassword(password, { fileKey });

  return PREFIX + JSON.stringify(encrypted) + NOTE;
}

async function getStoredRecord(): Promise<string | null> {
  const response = await apiRequest<FileKeyResponse>(
    "/telegram/file-key",
  );

  return response.record;
}

async function saveRecord(record: string): Promise<void> {
  await apiRequest<FileKeySaveResponse>(
    "/telegram/file-key",
    {
      method: "PUT",
      body: JSON.stringify({ record }),
    },
  );
}

function decodeRecord(record: string): unknown {
  if (!record.startsWith(PREFIX)) {
    throw new Error("Invalid Telegram file-key record.");
  }

  const encryptedJson = record
    .slice(PREFIX.length)
    .split("\n", 1)[0];

  try {
    return JSON.parse(encryptedJson);
  } catch {
    throw new Error("Telegram file-key record is corrupted.");
  }
}

/**
 * Retrieve the existing file encryption key from Telegram Saved Messages.
 * Creates and stores a new password-protected key if one doesn't exist.
 */
export async function loadOrCreateFileKey(
  password: string,
): Promise<string> {
  const existingRecord = await getStoredRecord();

  if (existingRecord) {
    const encrypted = decodeRecord(existingRecord);
    const secret = await openWithPassword(password, encrypted);

    if (
      !secret ||
      typeof secret !== "object" ||
      !("fileKey" in secret) ||
      typeof secret.fileKey !== "string"
    ) {
      throw new Error("Invalid file encryption key.");
    }

    return secret.fileKey;
  }

  const fileKey = newRawFileKey();
  const record = await encode(password, fileKey);

  await saveRecord(record);

  return fileKey;
}

/**
 * Re-encrypt the existing file key with a new Vault password.
 */
export async function rewrapFileKey(
  password: string,
  fileKey: string,
): Promise<void> {
  const record = await encode(password, fileKey);

  await saveRecord(record);
}