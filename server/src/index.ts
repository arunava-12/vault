import dotenv from "dotenv";
import { resolve } from "node:path";
import Fastify from "fastify";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import { prisma } from "./plugins/prisma";
import { healthRoutes } from "./routes/health";

dotenv.config({ path: resolve(__dirname, "../../.env") });

const app = Fastify({
  logger: true,
});

async function start() {
  try {
    await app.register(helmet);

    await app.register(cors, {
      origin: process.env.FRONTEND_URL ?? "http://localhost:3000",
      credentials: true,
    });

    await app.register(healthRoutes);

    const port = Number(process.env.PORT ?? 4000);
    const host = process.env.HOST ?? "127.0.0.1";

    await app.listen({ port, host });

    app.log.info(`Vault API running at http://${host}:${port}`);
  } catch (error) {
    app.log.error(error);
    process.exit(1);
  }
}

async function shutdown() {
  await app.close();
  await prisma.$disconnect();
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

void start();
