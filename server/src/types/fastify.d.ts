import "fastify";
import type { preHandlerHookHandler } from "fastify";

declare module "fastify" {
  interface FastifyRequest {
    user: {
      id: string;
      email: string;
      name: string | null;
      createdAt: Date;
    } | null;
  }

  interface FastifyInstance {
    authenticate: preHandlerHookHandler;
  }
}
