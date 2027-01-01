import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";
import { authRoutes } from "./auth";

describe("Authentication rate limits", () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    app = Fastify();

    await app.register(cookie);

    // Authentication is not needed for these rate-limit tests.
    app.decorate("authenticate", async () => {});

    await app.register(authRoutes);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  it("allows 3 registration attempts and blocks the 4th", async () => {
    for (let i = 0; i < 3; i++) {
      const response = await app.inject({
        method: "POST",
        url: "/auth/register",
        payload: {
          email: "invalid-email",
          password: "short",
        },
      });

      expect(response.statusCode).toBe(400);
    }

    const blockedResponse = await app.inject({
      method: "POST",
      url: "/auth/register",
      payload: {
        email: "invalid-email",
        password: "short",
      },
    });

    expect(blockedResponse.statusCode).toBe(429);
  });

  it("allows 5 login attempts and blocks the 6th", async () => {
    for (let i = 0; i < 5; i++) {
      const response = await app.inject({
        method: "POST",
        url: "/auth/login",
        payload: {
          email: "invalid-email",
          password: "",
        },
      });

      expect(response.statusCode).toBe(400);
    }

    const blockedResponse = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: {
        email: "invalid-email",
        password: "",
      },
    });

    expect(blockedResponse.statusCode).toBe(429);
  });
});
