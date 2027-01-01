import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import { registerOriginProtection } from "./origin-protection";

describe("Origin protection", () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    app = Fastify();

    registerOriginProtection(app, "http://localhost:3000");

    app.post("/mutation", async () => ({ success: true }));
    app.get("/read", async () => ({ success: true }));

    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  it("allows requests from the configured frontend", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/mutation",
      headers: { origin: "http://localhost:3000" },
    });

    expect(response.statusCode).toBe(200);
  });

  it("blocks requests from an untrusted origin", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/mutation",
      headers: { origin: "https://malicious.example" },
    });

    expect(response.statusCode).toBe(403);
    expect(response.json().error).toBe("Cross-origin request blocked");
  });

  it("allows requests without an Origin header", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/mutation",
    });

    expect(response.statusCode).toBe(200);
  });

  it("does not block GET requests from other origins", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/read",
      headers: { origin: "https://malicious.example" },
    });

    expect(response.statusCode).toBe(200);
  });
});
