import type { FastifyPluginAsync } from "fastify";
import rateLimit from "@fastify/rate-limit";
import { z } from "zod";
import { createHash } from "node:crypto";
import {
  startTelegramLogin,
  verifyTelegramCode,
  verifyTelegramPassword,
  getTelegramAccountStatus,
  disconnectTelegramAccount,
  getTelegramFileKey,
  saveTelegramFileKey,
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
};
