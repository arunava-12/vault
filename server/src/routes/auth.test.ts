import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";

const mocks = vi.hoisted(() => ({
  prisma: {
    user: {
      create: vi.fn(),
      findUnique: vi.fn(),
    },
  },
  hash: vi.fn(),
  verify: vi.fn(),
  createSession: vi.fn(),
  revokeSession: vi.fn(),
}));

vi.mock("../plugins/prisma", () => ({
  prisma: mocks.prisma,
}));

vi.mock("argon2", () => ({
  default: {
    hash: mocks.hash,
    verify: mocks.verify,
    argon2id: 2,
  },
}));

vi.mock("../lib/session", () => ({
  createSession: mocks.createSession,
  revokeSession: mocks.revokeSession,
}));

import { authRoutes } from "./auth";

const mockUser = {
  id: "user-123",
  email: "arunava@example.com",
  name: "Arunava",
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  passwordHash: "hashed-password",
};

describe("Authentication routes", () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    vi.clearAllMocks();
    mocks.hash.mockResolvedValue("dummy-hash");

    app = Fastify();

    await app.register(cookie);

    app.decorate("authenticate", async () => {});

    await app.register(authRoutes);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  describe("Registration", () => {
    it("registers a user and creates a session cookie", async () => {
      mocks.hash.mockResolvedValue("hashed-password");
      mocks.prisma.user.create.mockResolvedValue(mockUser);

      const response = await app.inject({
        method: "POST",
        url: "/auth/register",
        payload: {
          email: "  ARUNAVA@EXAMPLE.COM  ",
          password: "StrongPassword123",
          name: "Arunava",
        },
      });

      expect(response.statusCode).toBe(201);

      expect(mocks.hash).toHaveBeenCalledWith(
        "StrongPassword123",
        expect.any(Object),
      );

      expect(mocks.prisma.user.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            email: "arunava@example.com",
            passwordHash: "hashed-password",
            name: "Arunava",
          }),
        }),
      );

      expect(response.json().user.email).toBe("arunava@example.com");

      const setCookie = response.headers["set-cookie"];

      expect(setCookie).toContain("vault_session=");
      expect(setCookie).toContain("HttpOnly");
    });

    it("rejects duplicate email registration", async () => {
      mocks.hash.mockResolvedValue("hashed-password");

      mocks.prisma.user.create.mockRejectedValue({
        code: "P2002",
      });

      const response = await app.inject({
        method: "POST",
        url: "/auth/register",
        payload: {
          email: "arunava@example.com",
          password: "StrongPassword123",
        },
      });

      expect(response.statusCode).toBe(409);

      expect(response.json().error).toBe(
        "An account with this email already exists",
      );
    });

    it("rejects invalid registration details", async () => {
      const response = await app.inject({
        method: "POST",
        url: "/auth/register",
        payload: {
          email: "invalid-email",
          password: "short",
        },
      });

      expect(response.statusCode).toBe(400);
      expect(mocks.prisma.user.create).not.toHaveBeenCalled();
    });
  });

  describe("Login", () => {
    it("logs in a user with valid credentials", async () => {
      mocks.prisma.user.findUnique.mockResolvedValue(mockUser);
      mocks.verify.mockResolvedValue(true);

      mocks.createSession.mockResolvedValue({
        token: "mock-session-token",
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      });

      const response = await app.inject({
        method: "POST",
        url: "/auth/login",
        payload: {
          email: "ARUNAVA@EXAMPLE.COM",
          password: "StrongPassword123",
        },
      });

      expect(response.statusCode).toBe(200);

      expect(mocks.prisma.user.findUnique).toHaveBeenCalledWith({
        where: {
          email: "arunava@example.com",
        },
      });

      expect(mocks.verify).toHaveBeenCalledWith(
        "hashed-password",
        "StrongPassword123",
      );

      expect(mocks.createSession).toHaveBeenCalledWith("user-123");

      expect(response.json().user).toMatchObject({
        id: "user-123",
        email: "arunava@example.com",
        name: "Arunava",
      });

      expect(response.headers["set-cookie"]).toContain(
        "vault_session=mock-session-token",
      );
    });

    it("rejects login for an unknown user", async () => {
      mocks.prisma.user.findUnique.mockResolvedValue(null);

      const response = await app.inject({
        method: "POST",
        url: "/auth/login",
        payload: {
          email: "unknown@example.com",
          password: "StrongPassword123",
        },
      });

      expect(response.statusCode).toBe(401);

      expect(response.json().error).toBe(
        "Invalid email or password",
      );

      expect(mocks.verify).toHaveBeenCalledWith(
        "dummy-hash",
        "StrongPassword123",
      );
      expect(mocks.createSession).not.toHaveBeenCalled();
    });

    it("rejects an incorrect password", async () => {
      mocks.prisma.user.findUnique.mockResolvedValue(mockUser);
      mocks.verify.mockResolvedValue(false);

      const response = await app.inject({
        method: "POST",
        url: "/auth/login",
        payload: {
          email: "arunava@example.com",
          password: "WrongPassword123",
        },
      });

      expect(response.statusCode).toBe(401);

      expect(response.json().error).toBe(
        "Invalid email or password",
      );

      expect(mocks.createSession).not.toHaveBeenCalled();
    });
  });

  describe("Logout", () => {
    it("revokes the session and clears the cookie", async () => {
      mocks.revokeSession.mockResolvedValue(undefined);

      const response = await app.inject({
        method: "POST",
        url: "/auth/logout",
        headers: {
          cookie: "vault_session=mock-session-token",
        },
      });

      expect(response.statusCode).toBe(200);

      expect(mocks.revokeSession).toHaveBeenCalledWith(
        "mock-session-token",
      );

      expect(response.json().message).toBe(
        "Logged out successfully",
      );

      expect(response.headers["set-cookie"]).toContain(
        "vault_session=",
      );
    });

    it("allows logout without an existing session", async () => {
      const response = await app.inject({
        method: "POST",
        url: "/auth/logout",
      });

      expect(response.statusCode).toBe(200);
      expect(mocks.revokeSession).not.toHaveBeenCalled();
    });
  });

  describe("Authentication rate limits", () => {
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
});