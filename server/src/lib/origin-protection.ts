import type { FastifyInstance } from "fastify";

const STATE_CHANGING_METHODS = new Set([
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
]);

export function registerOriginProtection(
  app: FastifyInstance,
  allowedOrigin: string,
): void {
  app.addHook("onRequest", async (request, reply) => {
    const origin = request.headers.origin;

    if (
      STATE_CHANGING_METHODS.has(request.method) &&
      origin &&
      origin !== allowedOrigin
    ) {
      return reply.code(403).send({
        error: "Cross-origin request blocked",
      });
    }
  });
}
