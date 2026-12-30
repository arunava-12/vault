import dotenv from "dotenv";
import { resolve } from "node:path";

dotenv.config({ path: resolve(__dirname, "../../../.env") });

import {
  encryptTelegramSession,
  decryptTelegramSession,
} from "./telegram-crypto";

const session = "test-telegram-session-string";
const userId = "vault-user-123";
const accountId = "telegram-account-123";

const encrypted = encryptTelegramSession(
  session,
  userId,
  accountId
);

const decrypted = decryptTelegramSession(
  encrypted,
  userId,
  accountId
);

if (decrypted !== session) {
  throw new Error("Encryption round-trip failed");
}

console.log("Encryption/decryption: PASS");

try {
  decryptTelegramSession(encrypted, "another-user", accountId);
  throw new Error("User isolation test failed");
} catch (error) {
  if (
    error instanceof Error &&
    error.message === "User isolation test failed"
  ) {
    throw error;
  }

  console.log("User isolation: PASS");
}