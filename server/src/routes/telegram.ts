import type { FastifyPluginAsync } from "fastify";
import rateLimit from "@fastify/rate-limit";
import { z } from "zod";
import { createHash } from "node:crypto";
import {
  assertOwnedTelegramMessages,
  TelegramResourceOwnershipError,
} from "../lib/telegram-ownership";
import {
  startTelegramLogin,
  verifyTelegramCode,
  verifyTelegramPassword,
  getTelegramAccountStatus,
  disconnectTelegramAccount,
  getTelegramFileKey,
  saveTelegramFileKey,
  saveTelegramFilePart,
  finalizeTelegramFileUpload,
  streamTelegramFile,
  downloadTelegramThumbnail,
  deleteTelegramMessages,
  findMissingTelegramMessages,
} from "../lib/telegram-auth";

const phoneSchema = z.object({
  phone: z
    .string()
    .trim()
    .regex(/^\+[1-9]\d{7,14}$/, "Enter a valid international phone number"),
});

const codeSchema = z.object({
  code: z.string().trim().min(1).max(32),
});

const passwordSchema = z.object({
  password: z.string().min(1).max(256),
});

const fileKeySchema = z.object({
  record: z.string().min(1).max(16_384).startsWith("vault-key:v1:"),
});

const telegramFileIdSchema = z
  .string()
  .regex(/^[1-9]\d{0,18}$/)
  .refine(
    (value) =>
      /^[1-9]\d{0,18}$/.test(value) &&
      BigInt(value) <= BigInt("9223372036854775807"),
    "Invalid Telegram file ID",
  );

function getRpcErrorCode(error: unknown): string | undefined {
  if (
    typeof error === "object" &&
    error !== null &&
    "errorMessage" in error &&
    typeof error.errorMessage === "string"
  ) {
    return error.errorMessage;
  }

  return undefined;
}

function handleTelegramError(error: unknown) {
  const code = getRpcErrorCode(error);

  switch (code) {
    case "PHONE_NUMBER_INVALID":
      return { status: 400, error: "Invalid phone number" };

    case "PHONE_CODE_INVALID":
      return { status: 400, error: "Incorrect verification code" };

    case "PHONE_CODE_EXPIRED":
      return {
        status: 410,
        error: "Verification code expired. Request a new one.",
      };

    case "PHONE_NUMBER_FLOOD":
    case "FLOOD":
    case "FLOOD_WAIT":
      return {
        status: 429,
        error: "Too many attempts. Please try again later.",
      };

    case "PASSWORD_HASH_INVALID":
      return {
        status: 401,
        error: "Incorrect Telegram 2FA password",
      };

    default:
      return {
        status: 400,
        error: "Telegram authentication failed. Please try again.",
      };
  }
}

export const telegramRoutes: FastifyPluginAsync = async (app) => {
  await app.register(rateLimit, {
    global: false,

    keyGenerator: (request) => {
      const sessionToken = request.cookies?.vault_session;

      if (!sessionToken) {
        return request.ip;
      }

      return createHash("sha256").update(sessionToken).digest("hex");
    },
  });

  // Accept encrypted upload chunks as raw binary.
  app.addContentTypeParser(
    "application/octet-stream",
    { parseAs: "buffer" },
    (_request, body, done) => done(null, body),
  );

  // Retrieve Telegram account status.
  app.get(
    "/telegram/account",
    {
      preHandler: [app.authenticate],
      config: {
        rateLimit: {
          max: 30,
          timeWindow: "15 minutes",
        },
      },
    },
    async (request, reply) => {
      try {
        const result = await getTelegramAccountStatus(request.user!.id);

        return reply.code(200).send(result);
      } catch (error) {
        request.log.error(
          { err: error },
          "Failed to retrieve Telegram account status",
        );

        return reply.code(500).send({
          error: "Unable to retrieve Telegram account status",
        });
      }
    },
  );

  // Disconnect Telegram and remove its stored session.
  app.post(
    "/telegram/disconnect",
    {
      preHandler: [app.authenticate],
      config: {
        rateLimit: {
          max: 3,
          timeWindow: "15 minutes",
        },
      },
    },
    async (request, reply) => {
      try {
        const result = await disconnectTelegramAccount(request.user!.id);

        return reply.code(200).send({
          message: "Telegram account disconnected",
          ...result,
        });
      } catch (error) {
        request.log.error(
          { err: error },
          "Failed to disconnect Telegram account",
        );

        return reply.code(500).send({
          error: "Unable to disconnect Telegram account",
        });
      }
    },
  );

  // Request Telegram OTP.
  app.post(
    "/telegram/login/start",
    {
      preHandler: [app.authenticate],
      config: {
        rateLimit: {
          max: 3,
          timeWindow: "15 minutes",
        },
      },
    },
    async (request, reply) => {
      const parsed = phoneSchema.safeParse(request.body);

      if (!parsed.success) {
        return reply.code(400).send({
          error: "Invalid phone number. Include the country code.",
        });
      }

      try {
        const result = await startTelegramLogin(
          request.user!.id,
          parsed.data.phone,
        );

        return reply.code(200).send({
          message: "Telegram verification code requested",
          ...result,
        });
      } catch (error) {
        const result = handleTelegramError(error);

        return reply.code(result.status).send({
          error: result.error,
        });
      }
    },
  );

  // Verify Telegram OTP.
  app.post(
    "/telegram/login/verify",
    {
      preHandler: [app.authenticate],
      config: {
        rateLimit: {
          max: 5,
          timeWindow: "5 minutes",
        },
      },
    },
    async (request, reply) => {
      const parsed = codeSchema.safeParse(request.body);

      if (!parsed.success) {
        return reply.code(400).send({
          error: "Invalid verification code",
        });
      }

      try {
        const result = await verifyTelegramCode(
          request.user!.id,
          parsed.data.code,
        );

        return reply.code(200).send(result);
      } catch (error) {
        request.log.error({ err: error }, "Telegram OTP verification failed");

        if (error instanceof Error && error.message.includes("expired")) {
          return reply.code(410).send({
            error: error.message,
          });
        }

        const mapped = handleTelegramError(error);

        return reply.code(mapped.status).send({
          error: mapped.error,
        });
      }
    },
  );

  // Verify Telegram 2FA password.
  app.post(
    "/telegram/login/password",
    {
      preHandler: [app.authenticate],
      config: {
        rateLimit: {
          max: 5,
          timeWindow: "15 minutes",
        },
      },
    },
    async (request, reply) => {
      const parsed = passwordSchema.safeParse(request.body);

      if (!parsed.success) {
        return reply.code(400).send({
          error: "Invalid password",
        });
      }

      try {
        const result = await verifyTelegramPassword(
          request.user!.id,
          parsed.data.password,
        );

        return reply.code(200).send(result);
      } catch (error) {
        request.log.error({ err: error }, "Telegram 2FA verification failed");

        if (error instanceof Error && error.message.includes("expired")) {
          return reply.code(410).send({
            error: error.message,
          });
        }

        const mapped = handleTelegramError(error);

        return reply.code(mapped.status).send({
          error: mapped.error,
        });
      }
    },
  );

  // Retrieve encrypted file-key record from Telegram Saved Messages.
  app.get(
    "/telegram/file-key",
    {
      preHandler: [app.authenticate],
      config: {
        rateLimit: {
          max: 30,
          timeWindow: "15 minutes",
        },
      },
    },
    async (request, reply) => {
      try {
        const record = await getTelegramFileKey(request.user!.id);

        return reply.code(200).send({ record });
      } catch (error) {
        request.log.error(
          { err: error },
          "Failed to retrieve Telegram file-key record",
        );

        return reply.code(502).send({
          error: "Unable to retrieve file-key record from Telegram",
        });
      }
    },
  );

  // Create or update encrypted file-key record in Saved Messages.
  app.put(
    "/telegram/file-key",
    {
      preHandler: [app.authenticate],
      config: {
        rateLimit: {
          max: 10,
          timeWindow: "15 minutes",
        },
      },
    },
    async (request, reply) => {
      const parsed = fileKeySchema.safeParse(request.body);

      if (!parsed.success) {
        return reply.code(400).send({
          error: "Invalid encrypted file-key record",
        });
      }

      try {
        const result = await saveTelegramFileKey(
          request.user!.id,
          parsed.data.record,
        );

        return reply.code(200).send(result);
      } catch (error) {
        request.log.error(
          { err: error },
          "Failed to save Telegram file-key record",
        );

        return reply.code(502).send({
          error: "Unable to save file-key record to Telegram",
        });
      }
    },
  );

  // Upload one encrypted chunk to Telegram Saved Messages.
  app.put(
    "/telegram/upload/:fileId/:part",
    {
      preHandler: [app.authenticate],
      bodyLimit: 600 * 1024,
      config: {
        rateLimit: {
          max: 1200,
          timeWindow: "15 minutes",
        },
      },
    },
    async (request, reply) => {
      const params = z
        .object({
          fileId: telegramFileIdSchema,
          part: z.coerce.number().int().min(0).max(7999),
        })
        .safeParse(request.params);

      const query = z
        .object({
          totalParts: z.coerce.number().int().min(1).max(8000),
          isBig: z.enum(["true", "false"]),
        })
        .safeParse(request.query);

      if (!params.success || !query.success) {
        return reply.code(400).send({
          error: "Invalid upload chunk parameters",
        });
      }

      const bytes = request.body;

      if (
        !Buffer.isBuffer(bytes) ||
        bytes.length === 0 ||
        bytes.length > 512 * 1024
      ) {
        return reply.code(400).send({
          error: "Invalid encrypted chunk size",
        });
      }

      const { fileId, part } = params.data;
      const { totalParts, isBig } = query.data;

      if (
        part >= totalParts ||
        (isBig === "false" && totalParts * 512 * 1024 > 10 * 1024 * 1024)
      ) {
        return reply.code(400).send({
          error: "Invalid upload part configuration",
        });
      }

      try {
        const saved = await saveTelegramFilePart(request.user!.id, {
          fileId,
          part,
          totalParts,
          bytes,
          isBig: isBig === "true",
        });

        if (!saved) {
          return reply.code(502).send({
            error: "Telegram rejected the upload chunk",
          });
        }

        return reply.code(200).send({ saved: true, part });
      } catch (error) {
        const message = error instanceof Error ? error.message : "";

        if (
          message === "UPLOAD_CONFIGURATION_MISMATCH" ||
          message === "UPLOAD_NOT_ACCEPTING_CHUNKS"
        ) {
          return reply.code(409).send({
            error: "Upload session conflict",
          });
        }

        request.log.error(
          { err: error, part },
          "Failed to upload encrypted Telegram file chunk",
        );

        return reply.code(502).send({
          error: "Unable to upload encrypted chunk to Telegram",
        });
      }
    },
  );

  // Finalize uploaded encrypted parts as a Telegram document.
  app.post(
    "/telegram/upload/finalize",
    {
      preHandler: [app.authenticate],
      config: {
        rateLimit: {
          max: 60,
          timeWindow: "15 minutes",
        },
      },
    },
    async (request, reply) => {
      const schema = z.object({
        fileId: telegramFileIdSchema,
        totalParts: z.number().int().min(1).max(8000),
        fileName: z.string().regex(/^[a-f0-9]{16}\.bin$/),
        isBig: z.boolean(),
      });

      const parsed = schema.safeParse(request.body);

      if (!parsed.success) {
        return reply.code(400).send({
          error: "Invalid upload finalization parameters",
        });
      }

      try {
        const result = await finalizeTelegramFileUpload(
          request.user!.id,
          parsed.data,
        );

        return reply.code(200).send(result);
      } catch (error) {
        const message = error instanceof Error ? error.message : "";

        if (
          message === "Upload configuration mismatch" ||
          message === "Upload filename mismatch" ||
          message === "Unable to initialize upload finalization state"
        ) {
          return reply.code(409).send({
            error: "Upload finalization conflict",
          });
        }

        request.log.error(
          { err: error },
          "Failed to finalize encrypted Telegram upload",
        );

        return reply.code(502).send({
          error: "Unable to finalize Telegram upload",
        });
      }
    },
  );

  // Stream an encrypted document from Telegram Saved Messages.
  app.get(
    "/telegram/download/:messageId",
    {
      preHandler: [app.authenticate],
      config: {
        rateLimit: {
          max: 60,
          timeWindow: "15 minutes",
        },
      },
    },
    async (request, reply) => {
      const paramsSchema = z.object({
        messageId: z.string().regex(/^[1-9]\d{0,9}$/),
      });

      const parsed = paramsSchema.safeParse(request.params);

      if (!parsed.success) {
        return reply.code(400).send({
          error: "Invalid Telegram message ID",
        });
      }

      const messageId = Number(parsed.data.messageId);

      if (!Number.isSafeInteger(messageId)) {
        return reply.code(400).send({
          error: "Invalid Telegram message ID",
        });
      }

      try {
        await assertOwnedTelegramMessages(request.user!.id, [messageId]);
      } catch (error) {
        if (error instanceof TelegramResourceOwnershipError) {
          return reply.code(403).send({
            error: "You do not have access to this Telegram file",
          });
        }

        request.log.error(
          { err: error },
          "Failed to verify Telegram download ownership",
        );

        return reply.code(500).send({
          error: "Unable to verify Telegram file ownership",
        });
      }

      const controller = new AbortController();
      const stream = streamTelegramFile(
        request.user!.id,
        messageId,
        controller.signal,
      );

      reply.raw.on("close", () => {
        if (!reply.raw.writableEnded) {
          controller.abort();
          stream.destroy();
        }
      });

      return reply
        .code(200)
        .header("Content-Type", "application/octet-stream")
        .header("Cache-Control", "no-store")
        .header("X-Content-Type-Options", "nosniff")
        .send(stream);
    },
  );

  // Retrieve a Telegram-generated thumbnail for an unencrypted document.
  app.get(
    "/telegram/thumbnail/:messageId",
    {
      preHandler: [app.authenticate],
      config: {
        rateLimit: {
          max: 120,
          timeWindow: "15 minutes",
        },
      },
    },
    async (request, reply) => {
      const parsed = z
        .object({
          messageId: z.string().regex(/^[1-9]\d{0,9}$/),
        })
        .safeParse(request.params);

      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid Telegram message ID" });
      }

      try {
        const bytes = await downloadTelegramThumbnail(
          request.user!.id,
          Number(parsed.data.messageId),
        );

        if (!bytes)
          return reply.code(404).send({ error: "Thumbnail not found" });

        return reply
          .code(200)
          .header("Content-Type", "image/jpeg")
          .header("Cache-Control", "private, no-store")
          .header("X-Content-Type-Options", "nosniff")
          .send(bytes);
      } catch (error) {
        if (error instanceof TelegramResourceOwnershipError) {
          return reply.code(403).send({
            error: "You do not have access to this Telegram file",
          });
        }

        request.log.error(
          { err: error },
          "Failed to download Telegram thumbnail",
        );
        return reply
          .code(502)
          .send({ error: "Unable to download Telegram thumbnail" });
      }
    },
  );

  // Permanently delete Telegram Saved Messages backing Vault files.
  app.post(
    "/telegram/files/delete",
    {
      preHandler: [app.authenticate],
      config: {
        rateLimit: {
          max: 30,
          timeWindow: "15 minutes",
        },
      },
    },
    async (request, reply) => {
      const schema = z.object({
        messageIds: z
          .array(z.number().int().positive().max(2_147_483_647))
          .max(8000),
      });

      const parsed = schema.safeParse(request.body);

      if (!parsed.success) {
        return reply.code(400).send({
          error: "Invalid Telegram message IDs",
        });
      }

      try {
        const messageIds = [...new Set(parsed.data.messageIds)];

        if (messageIds.length === 0) {
          return reply.code(200).send({ deleted: 0 });
        }

        await deleteTelegramMessages(request.user!.id, messageIds);

        return reply.code(200).send({
          deleted: messageIds.length,
        });
      } catch (error) {
        if (error instanceof TelegramResourceOwnershipError) {
          return reply.code(403).send({
            error: "You do not have access to one or more Telegram files",
          });
        }

        request.log.error({ err: error }, "Failed to delete Telegram files");

        return reply.code(502).send({
          error: "Unable to delete Telegram files",
        });
      }
    },
  );

  // Verify whether Telegram messages still contain documents.
  app.post(
    "/telegram/files/verify",
    {
      preHandler: [app.authenticate],
      config: {
        rateLimit: {
          max: 30,
          timeWindow: "15 minutes",
        },
      },
    },
    async (request, reply) => {
      const schema = z.object({
        messageIds: z
          .array(z.number().int().positive().max(2_147_483_647))
          .max(8000),
      });

      const parsed = schema.safeParse(request.body);

      if (!parsed.success) {
        return reply.code(400).send({
          error: "Invalid Telegram message IDs",
        });
      }

      try {
        const messageIds = [...new Set(parsed.data.messageIds)];

        if (messageIds.length === 0) {
          return reply.code(200).send({ missing: [] });
        }

        const missing = await findMissingTelegramMessages(
          request.user!.id,
          messageIds,
        );

        return reply.code(200).send({ missing });
      } catch (error) {
        if (error instanceof TelegramResourceOwnershipError) {
          return reply.code(403).send({
            error: "You do not have access to one or more Telegram files",
          });
        }

        request.log.error({ err: error }, "Failed to verify Telegram files");
        return reply.code(502).send({
          error: "Unable to verify Telegram files",
        });
      }
    },
  );
};
