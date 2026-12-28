import { FastifyInstance } from "fastify";
import { prisma } from "../plugins/prisma";

export async function healthRoutes(app: FastifyInstance) {
  app.get("/health", async (_request, reply) => {
    try {
      await prisma.$queryRaw`SELECT 1`;

      return {
        status: "ok",
        service: "vault-api",
        database: "connected",
        timestamp: new Date().toISOString(),
      };
    } catch {
      return reply.code(503).send({
        status: "error",
        service: "vault-api",
        database: "disconnected",
        timestamp: new Date().toISOString(),
      });
    }
  });
}
