import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  session: {
    create: vi.fn(),
    findUnique: vi.fn(),
    deleteMany: vi.fn(),
  },
}));

vi.mock("../plugins/prisma", () => ({
  prisma: {
    session: mocks.session,
  },
}));

import {
  createSession,
  getSessionUser,
  hashSessionToken,
  revokeSession,
} from "./session";

describe("Session management", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("hashSessionToken", () => {
    it("generates a deterministic SHA-256 hash", () => {
      const first = hashSessionToken("test-token");
      const second = hashSessionToken("test-token");

      expect(first).toBe(second);
      expect(first).toMatch(/^[a-f0-9]{64}$/);
    });

    it("generates different hashes for different tokens", () => {
      expect(hashSessionToken("token-one")).not.toBe(
        hashSessionToken("token-two"),
      );
    });
  });

  describe("createSession", () => {
    it("creates a session with a hashed token and seven-day expiry", async () => {
      const now = new Date("2027-01-01T10:00:00.000Z");

      vi.spyOn(Date, "now").mockReturnValue(now.getTime());
      mocks.session.create.mockResolvedValue({});

      const result = await createSession("user-123");

      expect(result.token).toHaveLength(43);

      expect(result.expiresAt).toEqual(
        new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000),
      );

      expect(mocks.session.create).toHaveBeenCalledWith({
        data: {
          userId: "user-123",
          tokenHash: hashSessionToken(result.token),
          expiresAt: result.expiresAt,
        },
      });
    });
  });

  describe("getSessionUser", () => {
    it("returns the user for a valid session", async () => {
      const user = {
        id: "user-123",
        email: "arunava@example.com",
        name: "Arunava",
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
      };

      mocks.session.findUnique.mockResolvedValue({
        expiresAt: new Date(Date.now() + 60_000),
        user,
      });

      const result = await getSessionUser("valid-token");

      expect(result).toEqual(user);

      expect(mocks.session.findUnique).toHaveBeenCalledWith({
        where: {
          tokenHash: hashSessionToken("valid-token"),
        },
        select: {
          expiresAt: true,
          user: {
            select: {
              id: true,
              email: true,
              name: true,
              createdAt: true,
            },
          },
        },
      });

      expect(mocks.session.deleteMany).not.toHaveBeenCalled();
    });

    it("returns null when the session does not exist", async () => {
      mocks.session.findUnique.mockResolvedValue(null);

      const result = await getSessionUser("unknown-token");

      expect(result).toBeNull();
      expect(mocks.session.deleteMany).not.toHaveBeenCalled();
    });

    it("deletes and rejects an expired session", async () => {
      mocks.session.findUnique.mockResolvedValue({
        expiresAt: new Date(Date.now() - 60_000),
        user: {
          id: "user-123",
          email: "arunava@example.com",
          name: "Arunava",
          createdAt: new Date(),
        },
      });

      mocks.session.deleteMany.mockResolvedValue({ count: 1 });

      const result = await getSessionUser("expired-token");

      expect(result).toBeNull();

      expect(mocks.session.deleteMany).toHaveBeenCalledWith({
        where: {
          tokenHash: hashSessionToken("expired-token"),
        },
      });
    });
  });

  describe("revokeSession", () => {
    it("deletes the session using its hashed token", async () => {
      mocks.session.deleteMany.mockResolvedValue({ count: 1 });

      await revokeSession("session-to-revoke");

      expect(mocks.session.deleteMany).toHaveBeenCalledWith({
        where: {
          tokenHash: hashSessionToken("session-to-revoke"),
        },
      });
    });
  });
});
