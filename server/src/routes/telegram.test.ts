import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";
import { TelegramResourceOwnershipError } from "../lib/telegram-ownership";

const mocks = vi.hoisted(() => ({
  startTelegramLogin: vi.fn(),
  verifyTelegramCode: vi.fn(),
  verifyTelegramPassword: vi.fn(),
  getTelegramAccountStatus: vi.fn(),
  disconnectTelegramAccount: vi.fn(),
  getTelegramFileKey: vi.fn(),
  saveTelegramFileKey: vi.fn(),
  saveTelegramFilePart: vi.fn(),
  finalizeTelegramFileUpload: vi.fn(),
  streamTelegramFile: vi.fn(),
  downloadTelegramThumbnail: vi.fn(),
  deleteTelegramMessages: vi.fn(),
  findMissingTelegramMessages: vi.fn(),
  assertOwnedTelegramMessages: vi.fn(),
}));

vi.mock("../lib/telegram-auth", () => ({
  startTelegramLogin: mocks.startTelegramLogin,
  verifyTelegramCode: mocks.verifyTelegramCode,
  verifyTelegramPassword: mocks.verifyTelegramPassword,
  getTelegramAccountStatus: mocks.getTelegramAccountStatus,
  disconnectTelegramAccount: mocks.disconnectTelegramAccount,
  getTelegramFileKey: mocks.getTelegramFileKey,
  saveTelegramFileKey: mocks.saveTelegramFileKey,
  saveTelegramFilePart: mocks.saveTelegramFilePart,
  finalizeTelegramFileUpload: mocks.finalizeTelegramFileUpload,
  streamTelegramFile: mocks.streamTelegramFile,
  downloadTelegramThumbnail: mocks.downloadTelegramThumbnail,
  deleteTelegramMessages: mocks.deleteTelegramMessages,
  findMissingTelegramMessages: mocks.findMissingTelegramMessages,
}));

vi.mock("../lib/telegram-ownership", () => ({
  assertOwnedTelegramMessages: mocks.assertOwnedTelegramMessages,
  TelegramResourceOwnershipError: class TelegramResourceOwnershipError extends Error {},
}));

import { telegramRoutes } from "./telegram";

const mockUser = {
  id: "user-123",
  email: "arunava@example.com",
  name: "Arunava",
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
};

describe("Telegram routes", () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    vi.clearAllMocks();

    app = Fastify();

    await app.register(cookie);

    app.decorate("authenticate", async (request, reply) => {
      if (request.headers["x-test-user"] !== "user-123") {
        return reply.code(401).send({
          error: "Unauthorized",
        });
      }

      request.user = mockUser;
    });

    await app.register(telegramRoutes);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  describe("Authentication", () => {
    it("rejects upload requests without authentication", async () => {
      const response = await app.inject({
        method: "PUT",
        url: "/telegram/upload/12345/0?totalParts=1&isBig=false",
        headers: {
          "content-type": "application/octet-stream",
        },
        payload: Buffer.from("encrypted-data"),
      });

      expect(response.statusCode).toBe(401);
      expect(mocks.saveTelegramFilePart).not.toHaveBeenCalled();
    });
  });

  describe("Upload chunks", () => {
    it("uploads a valid encrypted chunk for the authenticated user", async () => {
      mocks.saveTelegramFilePart.mockResolvedValue(true);

      const bytes = Buffer.from("encrypted-data");

      const response = await app.inject({
        method: "PUT",
        url: "/telegram/upload/12345/0?totalParts=2&isBig=false",
        headers: {
          "x-test-user": "user-123",
          "content-type": "application/octet-stream",
        },
        payload: bytes,
      });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        saved: true,
        part: 0,
      });

      expect(mocks.saveTelegramFilePart).toHaveBeenCalledWith(
        "user-123",
        {
          fileId: "12345",
          part: 0,
          totalParts: 2,
          bytes,
          isBig: false,
        },
      );
    });

    it("rejects an invalid Telegram file ID", async () => {
      const response = await app.inject({
        method: "PUT",
        url: "/telegram/upload/invalid/0?totalParts=1&isBig=false",
        headers: {
          "x-test-user": "user-123",
          "content-type": "application/octet-stream",
        },
        payload: Buffer.from("encrypted-data"),
      });

      expect(response.statusCode).toBe(400);
      expect(mocks.saveTelegramFilePart).not.toHaveBeenCalled();
    });

    it("rejects a chunk index greater than or equal to total parts", async () => {
      const response = await app.inject({
        method: "PUT",
        url: "/telegram/upload/12345/2?totalParts=2&isBig=false",
        headers: {
          "x-test-user": "user-123",
          "content-type": "application/octet-stream",
        },
        payload: Buffer.from("encrypted-data"),
      });

      expect(response.statusCode).toBe(400);
      expect(mocks.saveTelegramFilePart).not.toHaveBeenCalled();
    });

    it("returns 502 when Telegram rejects an upload chunk", async () => {
      mocks.saveTelegramFilePart.mockResolvedValue(false);

      const response = await app.inject({
        method: "PUT",
        url: "/telegram/upload/12345/0?totalParts=1&isBig=false",
        headers: {
          "x-test-user": "user-123",
          "content-type": "application/octet-stream",
        },
        payload: Buffer.from("encrypted-data"),
      });

      expect(response.statusCode).toBe(502);
      expect(response.json().error).toBe(
        "Telegram rejected the upload chunk",
      );
    });

    it("returns 409 when the upload configuration conflicts", async () => {
      mocks.saveTelegramFilePart.mockRejectedValue(
        new Error("UPLOAD_CONFIGURATION_MISMATCH"),
      );

      const response = await app.inject({
        method: "PUT",
        url: "/telegram/upload/12345/0?totalParts=1&isBig=false",
        headers: {
          "x-test-user": "user-123",
          "content-type": "application/octet-stream",
        },
        payload: Buffer.from("encrypted-data"),
      });

      expect(response.statusCode).toBe(409);
      expect(response.json().error).toBe("Upload session conflict");
    });
  });

  describe("Upload finalization", () => {
    it("finalizes an upload for the authenticated user", async () => {
      const result = {
        tg: {
          chatId: "me",
          messageId: 123,
          documentId: "456",
          accessHash: "789",
          dcId: 2,
        },
      };

      mocks.finalizeTelegramFileUpload.mockResolvedValue(result);

      const payload = {
        fileId: "12345",
        totalParts: 2,
        fileName: "0123456789abcdef.bin",
        isBig: false,
      };

      const response = await app.inject({
        method: "POST",
        url: "/telegram/upload/finalize",
        headers: {
          "x-test-user": "user-123",
        },
        payload,
      });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual(result);

      expect(mocks.finalizeTelegramFileUpload).toHaveBeenCalledWith(
        "user-123",
        payload,
      );
    });

    it("rejects an invalid upload filename", async () => {
      const response = await app.inject({
        method: "POST",
        url: "/telegram/upload/finalize",
        headers: {
          "x-test-user": "user-123",
        },
        payload: {
          fileId: "12345",
          totalParts: 2,
          fileName: "malicious-file.exe",
          isBig: false,
        },
      });

      expect(response.statusCode).toBe(400);
      expect(mocks.finalizeTelegramFileUpload).not.toHaveBeenCalled();
    });

    it("returns 409 when upload finalization conflicts", async () => {
      mocks.finalizeTelegramFileUpload.mockRejectedValue(
        new Error("Upload filename mismatch"),
      );

      const response = await app.inject({
        method: "POST",
        url: "/telegram/upload/finalize",
        headers: {
          "x-test-user": "user-123",
        },
        payload: {
          fileId: "12345",
          totalParts: 2,
          fileName: "0123456789abcdef.bin",
          isBig: false,
        },
      });

      expect(response.statusCode).toBe(409);
      expect(response.json().error).toBe(
        "Upload finalization conflict",
      );
    });
  });

  describe("Downloads", () => {
    it("rejects invalid Telegram message IDs", async () => {
      const response = await app.inject({
        method: "GET",
        url: "/telegram/download/invalid",
        headers: { "x-test-user": "user-123" },
      });

      expect(response.statusCode).toBe(400);
      expect(mocks.assertOwnedTelegramMessages).not.toHaveBeenCalled();
      expect(mocks.streamTelegramFile).not.toHaveBeenCalled();
    });

    it("rejects downloads when ownership verification fails", async () => {
      mocks.assertOwnedTelegramMessages.mockRejectedValue(
        new TelegramResourceOwnershipError(),
      );

      const response = await app.inject({
        method: "GET",
        url: "/telegram/download/123",
        headers: { "x-test-user": "user-123" },
      });

      expect(response.statusCode).toBe(403);
      expect(mocks.assertOwnedTelegramMessages).toHaveBeenCalledWith(
        "user-123",
        [123],
      );
      expect(mocks.streamTelegramFile).not.toHaveBeenCalled();
    });
  });

  describe("Thumbnails", () => {
    it("returns a thumbnail with the correct content type", async () => {
      const thumbnail = Buffer.from("fake-thumbnail");

      mocks.downloadTelegramThumbnail.mockResolvedValue(thumbnail);

      const response = await app.inject({
        method: "GET",
        url: "/telegram/thumbnail/123",
        headers: { "x-test-user": "user-123" },
      });

      expect(response.statusCode).toBe(200);
      expect(response.headers["content-type"]).toContain("image/jpeg");
      expect(response.rawPayload).toEqual(thumbnail);

      expect(mocks.downloadTelegramThumbnail).toHaveBeenCalledWith(
        "user-123",
        123,
      );
    });

    it("returns 404 when a thumbnail does not exist", async () => {
      mocks.downloadTelegramThumbnail.mockResolvedValue(null);

      const response = await app.inject({
        method: "GET",
        url: "/telegram/thumbnail/123",
        headers: { "x-test-user": "user-123" },
      });

      expect(response.statusCode).toBe(404);
    });

    it("rejects access to an unowned thumbnail", async () => {
      mocks.downloadTelegramThumbnail.mockRejectedValue(
        new TelegramResourceOwnershipError(),
      );

      const response = await app.inject({
        method: "GET",
        url: "/telegram/thumbnail/123",
        headers: { "x-test-user": "user-123" },
      });

      expect(response.statusCode).toBe(403);
    });
  });

  describe("File deletion", () => {
    it("deduplicates message IDs before deleting", async () => {
      mocks.deleteTelegramMessages.mockResolvedValue(undefined);

      const response = await app.inject({
        method: "POST",
        url: "/telegram/files/delete",
        headers: { "x-test-user": "user-123" },
        payload: {
          messageIds: [123, 123, 456],
        },
      });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ deleted: 2 });

      expect(mocks.deleteTelegramMessages).toHaveBeenCalledWith(
        "user-123",
        [123, 456],
      );
    });

    it("rejects deletion when ownership verification fails", async () => {
      mocks.deleteTelegramMessages.mockRejectedValue(
        new TelegramResourceOwnershipError(),
      );

      const response = await app.inject({
        method: "POST",
        url: "/telegram/files/delete",
        headers: { "x-test-user": "user-123" },
        payload: {
          messageIds: [123],
        },
      });

      expect(response.statusCode).toBe(403);
      expect(mocks.deleteTelegramMessages).toHaveBeenCalledWith(
        "user-123",
        [123],
      );
    });

    it("returns zero without calling Telegram for an empty batch", async () => {
      const response = await app.inject({
        method: "POST",
        url: "/telegram/files/delete",
        headers: { "x-test-user": "user-123" },
        payload: {
          messageIds: [],
        },
      });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ deleted: 0 });
      expect(mocks.deleteTelegramMessages).not.toHaveBeenCalled();
    });
  });

  describe("File verification", () => {
    it("returns missing message IDs for the authenticated user", async () => {
      mocks.findMissingTelegramMessages.mockResolvedValue([456]);

      const response = await app.inject({
        method: "POST",
        url: "/telegram/files/verify",
        headers: { "x-test-user": "user-123" },
        payload: {
          messageIds: [123, 456],
        },
      });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        missing: [456],
      });

      expect(mocks.findMissingTelegramMessages).toHaveBeenCalledWith(
        "user-123",
        [123, 456],
      );
    });

    it("rejects verification when ownership verification fails", async () => {
      mocks.findMissingTelegramMessages.mockRejectedValue(
        new TelegramResourceOwnershipError(),
      );

      const response = await app.inject({
        method: "POST",
        url: "/telegram/files/verify",
        headers: { "x-test-user": "user-123" },
        payload: {
          messageIds: [123],
        },
      });

      expect(response.statusCode).toBe(403);
    });
  });

    describe("Telegram account", () => {
    it("returns account status for the authenticated user", async () => {
      mocks.getTelegramAccountStatus.mockResolvedValue({
        connected: true,
        account: { username: "arunava" },
      });

      const response = await app.inject({
        method: "GET",
        url: "/telegram/account",
        headers: { "x-test-user": "user-123" },
      });

      expect(response.statusCode).toBe(200);
      expect(response.json().connected).toBe(true);
      expect(mocks.getTelegramAccountStatus).toHaveBeenCalledWith("user-123");
    });

    it("disconnects the authenticated user's Telegram account", async () => {
      mocks.disconnectTelegramAccount.mockResolvedValue({
        disconnected: true,
        telegramRevoked: true,
      });

      const response = await app.inject({
        method: "POST",
        url: "/telegram/disconnect",
        headers: { "x-test-user": "user-123" },
      });

      expect(response.statusCode).toBe(200);
      expect(response.json().disconnected).toBe(true);
      expect(mocks.disconnectTelegramAccount).toHaveBeenCalledWith("user-123");
    });
  });

  describe("Telegram login", () => {
    it("starts login with a normalized phone number", async () => {
      mocks.startTelegramLogin.mockResolvedValue({
        isCodeViaApp: true,
        expiresIn: 300,
      });

      const response = await app.inject({
        method: "POST",
        url: "/telegram/login/start",
        headers: { "x-test-user": "user-123" },
        payload: { phone: " +919876543210 " },
      });

      expect(response.statusCode).toBe(200);
      expect(mocks.startTelegramLogin).toHaveBeenCalledWith(
        "user-123",
        "+919876543210",
      );
    });

    it("rejects an invalid phone number", async () => {
      const response = await app.inject({
        method: "POST",
        url: "/telegram/login/start",
        headers: { "x-test-user": "user-123" },
        payload: { phone: "9876543210" },
      });

      expect(response.statusCode).toBe(400);
      expect(mocks.startTelegramLogin).not.toHaveBeenCalled();
    });

    it("maps an invalid Telegram phone RPC error", async () => {
      mocks.startTelegramLogin.mockRejectedValue({
        errorMessage: "PHONE_NUMBER_INVALID",
      });

      const response = await app.inject({
        method: "POST",
        url: "/telegram/login/start",
        headers: { "x-test-user": "user-123" },
        payload: { phone: "+919876543210" },
      });

      expect(response.statusCode).toBe(400);
      expect(response.json().error).toBe("Invalid phone number");
    });

    it("verifies a Telegram OTP for the authenticated user", async () => {
      mocks.verifyTelegramCode.mockResolvedValue({
        authenticated: true,
      });

      const response = await app.inject({
        method: "POST",
        url: "/telegram/login/verify",
        headers: { "x-test-user": "user-123" },
        payload: { code: "12345" },
      });

      expect(response.statusCode).toBe(200);
      expect(mocks.verifyTelegramCode).toHaveBeenCalledWith(
        "user-123",
        "12345",
      );
    });

    it("returns 410 when the OTP challenge has expired", async () => {
      mocks.verifyTelegramCode.mockRejectedValue(
        new Error("Telegram login expired. Please try again."),
      );

      const response = await app.inject({
        method: "POST",
        url: "/telegram/login/verify",
        headers: { "x-test-user": "user-123" },
        payload: { code: "12345" },
      });

      expect(response.statusCode).toBe(410);
    });

    it("verifies a Telegram 2FA password", async () => {
      mocks.verifyTelegramPassword.mockResolvedValue({
        authenticated: true,
      });

      const response = await app.inject({
        method: "POST",
        url: "/telegram/login/password",
        headers: { "x-test-user": "user-123" },
        payload: { password: "test-password" },
      });

      expect(response.statusCode).toBe(200);
      expect(mocks.verifyTelegramPassword).toHaveBeenCalledWith(
        "user-123",
        "test-password",
      );
    });

    it("maps an incorrect Telegram 2FA password", async () => {
      mocks.verifyTelegramPassword.mockRejectedValue({
        errorMessage: "PASSWORD_HASH_INVALID",
      });

      const response = await app.inject({
        method: "POST",
        url: "/telegram/login/password",
        headers: { "x-test-user": "user-123" },
        payload: { password: "wrong-password" },
      });

      expect(response.statusCode).toBe(401);
      expect(response.json().error).toBe(
        "Incorrect Telegram 2FA password",
      );
    });
  });

  describe("Encrypted file key", () => {
    it("retrieves the encrypted file-key record", async () => {
      mocks.getTelegramFileKey.mockResolvedValue(
        "vault-key:v1:encrypted-record",
      );

      const response = await app.inject({
        method: "GET",
        url: "/telegram/file-key",
        headers: { "x-test-user": "user-123" },
      });

      expect(response.statusCode).toBe(200);
      expect(response.json().record).toBe(
        "vault-key:v1:encrypted-record",
      );
      expect(mocks.getTelegramFileKey).toHaveBeenCalledWith("user-123");
    });

    it("returns null when no file-key record exists", async () => {
      mocks.getTelegramFileKey.mockResolvedValue(null);

      const response = await app.inject({
        method: "GET",
        url: "/telegram/file-key",
        headers: { "x-test-user": "user-123" },
      });

      expect(response.statusCode).toBe(200);
      expect(response.json().record).toBeNull();
    });

    it("saves a valid encrypted file-key record", async () => {
      mocks.saveTelegramFileKey.mockResolvedValue({
        saved: true,
        updated: false,
      });

      const record = "vault-key:v1:encrypted-record";

      const response = await app.inject({
        method: "PUT",
        url: "/telegram/file-key",
        headers: { "x-test-user": "user-123" },
        payload: { record },
      });

      expect(response.statusCode).toBe(200);
      expect(mocks.saveTelegramFileKey).toHaveBeenCalledWith(
        "user-123",
        record,
      );
    });

    it("rejects an invalid encrypted file-key record", async () => {
      const response = await app.inject({
        method: "PUT",
        url: "/telegram/file-key",
        headers: { "x-test-user": "user-123" },
        payload: { record: "invalid-record" },
      });

      expect(response.statusCode).toBe(400);
      expect(mocks.saveTelegramFileKey).not.toHaveBeenCalled();
    });
  });
  
});
