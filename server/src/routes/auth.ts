import type { FastifyPluginAsync } from "fastify";
import argon2 from "argon2";
import { randomBytes, createHash } from "node:crypto";
import { z } from "zod";
import rateLimit from "@fastify/rate-limit";
import { prisma } from "../plugins/prisma";
import { createSession, revokeSession } from "../lib/session";

const SESSION_DURATION_MS = 7 * 24 * 60 * 60 * 1000;
const SESSION_COOKIE = "vault_session";

const registerSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(12).max(128),
  name: z.string().trim().min(1).max(100).optional(),
});

const loginSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(128),
});

export const authRoutes: FastifyPluginAsync = async (app) => {
  await app.register(rateLimit, {
    global: false,
  });

  // Used to reduce login timing differences for unknown accounts.
  const dummyPasswordHash = await argon2.hash(
    randomBytes(32).toString("hex"),
    { type: argon2.argon2id },
  );

  // REGISTER
  app.post(
    "/auth/register",
    {
      config: {
        rateLimit: {
          max: 3,
          timeWindow: "1 hour",
        },
      },
    },
    async (request, reply) => {
      const parsed = registerSchema.safeParse(request.body);

      if (!parsed.success) {
        return reply.code(400).send({
          error: "Invalid registration details",
          details: z.treeifyError(parsed.error),
        });
      }

      const email = parsed.data.email.toLowerCase();

      try {
        const passwordHash = await argon2.hash(parsed.data.password, {
          type: argon2.argon2id,
        });

        const token = randomBytes(32).toString("base64url");
        const tokenHash = createHash("sha256").update(token).digest("hex");
        const expiresAt = new Date(Date.now() + SESSION_DURATION_MS);

        const user = await prisma.user.create({
          data: {
            email,
            passwordHash,
            name: parsed.data.name,
            sessions: {
              create: {
                tokenHash,
                expiresAt,
              },
            },
          },
          select: {
            id: true,
            email: true,
            name: true,
            createdAt: true,
          },
        });

        return reply
          .setCookie(SESSION_COOKIE, token, {
            httpOnly: true,
            secure: process.env.NODE_ENV === "production",
            sameSite: process.env.NODE_ENV === "production" ? "none" : "lax",
            path: "/",
            maxAge: SESSION_DURATION_MS / 1000,
          })
          .code(201)
          .send({ user });
      } catch (error) {
        if (
          typeof error === "object" &&
          error !== null &&
          "code" in error &&
          error.code === "P2002"
        ) {
          return reply.code(409).send({
            error: "An account with this email already exists",
          });
        }

        request.log.error("Account registration failed");
        return reply.code(500).send({
          error: "Unable to create account",
        });
      }
    },
  );

  // LOGIN
  app.post(
    "/auth/login",
    {
      config: {
        rateLimit: {
          max: 5,
          timeWindow: "15 minutes",
        },
      },
    },
    async (request, reply) => {
      const parsed = loginSchema.safeParse(request.body);

      if (!parsed.success) {
        return reply.code(400).send({
          error: "Invalid email or password format",
        });
      }

      try {
        const email = parsed.data.email.toLowerCase();

        const user = await prisma.user.findUnique({
          where: { email },
        });

        if (!user) {
          await argon2.verify(dummyPasswordHash, parsed.data.password);

          return reply.code(401).send({
            error: "Invalid email or password",
          });
        }

        const passwordValid = await argon2.verify(
          user.passwordHash,
          parsed.data.password,
        );

        if (!passwordValid) {
          return reply.code(401).send({
            error: "Invalid email or password",
          });
        }

        const { token, expiresAt } = await createSession(user.id);

        return reply
          .setCookie(SESSION_COOKIE, token, {
            httpOnly: true,
            secure: process.env.NODE_ENV === "production",
            sameSite: process.env.NODE_ENV === "production" ? "none" : "lax",
            path: "/",
            maxAge: Math.floor((expiresAt.getTime() - Date.now()) / 1000),
          })
          .code(200)
          .send({
            user: {
              id: user.id,
              email: user.email,
              name: user.name,
              createdAt: user.createdAt,
            },
          });
      } catch {
        request.log.error("Login failed");
        return reply.code(500).send({
          error: "Unable to log in",
        });
      }
    },
  );

  // CURRENT USER — PROTECTED
  app.get(
    "/auth/me",
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      return reply.code(200).send({
        user: request.user,
      });
    },
  );

  // LOGOUT
  app.post("/auth/logout", async (request, reply) => {
    const token = request.cookies[SESSION_COOKIE];

    try {
      if (token) {
        await revokeSession(token);
      }

      return reply
        .clearCookie(SESSION_COOKIE, { path: "/" })
        .code(200)
        .send({ message: "Logged out successfully" });
    } catch {
      request.log.error("Logout failed");
      return reply.code(500).send({
        error: "Unable to log out",
      });
    }
  });
};
