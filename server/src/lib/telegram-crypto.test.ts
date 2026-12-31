import { describe, it, expect } from "vitest";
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

describe("Telegram session encryption", () => {
  it("encrypts and decrypts a session successfully", () => {
    const encrypted = encryptTelegramSession(
      session,
      userId,
      accountId
    );

    expect(decryptTelegramSession(
      encrypted,
      userId,
      accountId
    )).toBe(session);
  });

  it("generates a unique IV for every encryption", () => {
    const first = encryptTelegramSession(session, userId, accountId);
    const second = encryptTelegramSession(session, userId, accountId);

    expect(first.iv).not.toBe(second.iv);
  });

  it("prevents another user from decrypting the session", () => {
    const encrypted = encryptTelegramSession(session, userId, accountId);

    expect(() =>
      decryptTelegramSession(encrypted, "another-user", accountId)
    ).toThrow();
  });

  it("prevents another Telegram account from decrypting the session", () => {
    const encrypted = encryptTelegramSession(session, userId, accountId);

    expect(() =>
      decryptTelegramSession(encrypted, userId, "another-account")
    ).toThrow();
  });

  it("rejects modified ciphertext", () => {
    const encrypted = encryptTelegramSession(session, userId, accountId);

    const bytes = Buffer.from(encrypted.encryptedData, "base64");
    bytes[0] ^= 1;

    expect(() =>
      decryptTelegramSession(
        { ...encrypted, encryptedData: bytes.toString("base64") },
        userId,
        accountId
      )
    ).toThrow();
  });

  it("rejects a modified authentication tag", () => {
    const encrypted = encryptTelegramSession(session, userId, accountId);

    const bytes = Buffer.from(encrypted.authTag, "base64");
    bytes[0] ^= 1;

    expect(() =>
      decryptTelegramSession(
        { ...encrypted, authTag: bytes.toString("base64") },
        userId,
        accountId
      )
    ).toThrow();
  });

  it("rejects invalid encrypted-data format", () => {
    const encrypted = encryptTelegramSession(session, userId, accountId);

    expect(() =>
      decryptTelegramSession(
        { ...encrypted, iv: "invalid" },
        userId,
        accountId
      )
    ).toThrow("Invalid encrypted Telegram session format");
  });

  it("rejects unsupported key versions", () => {
    const encrypted = encryptTelegramSession(session, userId, accountId);

    expect(() =>
      decryptTelegramSession(
        { ...encrypted, keyVersion: 999 },
        userId,
        accountId
      )
    ).toThrow("Unsupported Telegram session key version");
  });

  it("rejects empty session or identifiers", () => {
    expect(() => encryptTelegramSession("", userId, accountId)).toThrow();
    expect(() => encryptTelegramSession(session, "", accountId)).toThrow();
    expect(() => encryptTelegramSession(session, userId, "")).toThrow();
  });

  it("rejects a missing encryption key", () => {
    const originalKey = process.env.TELEGRAM_SESSION_KEY;

    try {
      delete process.env.TELEGRAM_SESSION_KEY;

      expect(() =>
        encryptTelegramSession(session, userId, accountId)
      ).toThrow("Telegram session encryption key is not configured");
    } finally {
      if (originalKey === undefined) {
        delete process.env.TELEGRAM_SESSION_KEY;
      } else {
        process.env.TELEGRAM_SESSION_KEY = originalKey;
      }
    }
  });

  it("rejects an encryption key with an invalid length", () => {
    const originalKey = process.env.TELEGRAM_SESSION_KEY;

    try {
      process.env.TELEGRAM_SESSION_KEY = Buffer
        .alloc(16)
        .toString("base64");

      expect(() =>
        encryptTelegramSession(session, userId, accountId)
      ).toThrow("Telegram session encryption key must be 32 bytes");
    } finally {
      if (originalKey === undefined) {
        delete process.env.TELEGRAM_SESSION_KEY;
      } else {
        process.env.TELEGRAM_SESSION_KEY = originalKey;
      }
    }
  });
});