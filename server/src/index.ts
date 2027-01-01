import dotenv from "dotenv";
import { resolve } from "node:path";
import Fastify from "fastify";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import cookie from "@fastify/cookie";
import { prisma } from "./plugins/prisma";
import { getSessionUser } from "./lib/session";
import { healthRoutes } from "./routes/health";
import { authRoutes } from "./routes/auth";
import { telegramRoutes } from "./routes/telegram";
import { shutdownTelegramClients } from "./lib/telegram-auth";
import { validateProductionConfig } from "./lib/config";

dotenv.config({ path: resolve(__dirname, "../../.env") });

const app = Fastify({
  logger: true,
});

async function start() {
  try {
    validateProductionConfig();

    await app.register(helmet);
    await app.register(cookie);

    await app.register(cors, {
      origin: process.env.FRONTEND_URL ?? "http://localhost:3000",
      credentials: true,
      methods: ["GET", "HEAD", "POST", "PUT", "DELETE", "PATCH"],
    });

    const allowedOrigin = new URL(
      process.env.FRONTEND_URL ?? "http://localhost:3000",
    ).origin;

    const { registerOriginProtection } = await import(
      "./lib/origin-protection"
    );
    registerOriginProtection(app, allowedOrigin);

    // Attach an authenticated user to every request.
    app.decorateRequest("user", null);

    app.decorate("authenticate", async (request, reply) => {
      const token = request.cookies.vault_session;

      if (!token) {
        return reply.code(401).send({
          error: "Authentication required",
        });
      }

      try {
        const user = await getSessionUser(token);

        if (!user) {
          return reply.code(401).send({
            error: "Invalid or expired session",
          });
        }

        request.user = user;
      } catch (error) {
        request.log.error(error);
        return reply.code(500).send({
          error: "Unable to authenticate request",
        });
      }
    });

    await app.register(healthRoutes);
    await app.register(authRoutes);
    await app.register(telegramRoutes);

    const port = Number(process.env.PORT ?? 4000);
    const host = process.env.HOST ?? (process.env.NODE_ENV === "production" ? "0.0.0.0" : "127.0.0.1");

    await app.listen({ port, host });

    app.log.info(`Vault API running at http://${host}:${port}`);
  } catch (error) {
    app.log.error(error);
    process.exit(1);
  }
}

async function shutdown() {
  await app.close();
  await shutdownTelegramClients();
  await prisma.$disconnect();
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

void start();
