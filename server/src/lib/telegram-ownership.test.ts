import { beforeEach, describe, expect, it, vi } from "vitest";

const { findMany } = vi.hoisted(() => ({
  findMany: vi.fn(),
}));

vi.mock("../plugins/prisma", () => ({
  prisma: {
    telegramUpload: {
      findMany,
    },
  },
}));

import {
  assertOwnedTelegramMessages,
  TelegramResourceOwnershipError,
} from "./telegram-ownership";

describe("assertOwnedTelegramMessages", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("allows messages owned by the authenticated user", async () => {
    findMany.mockResolvedValue([
      { telegramMessageId: 101n },
      { telegramMessageId: 102n },
    ]);

    await expect(
      assertOwnedTelegramMessages("user-1", [101, 102]),
    ).resolves.toBeUndefined();

    expect(findMany).toHaveBeenCalledWith({
      where: {
        userId: "user-1",
        status: "COMPLETED",
        telegramMessageId: {
          in: [101n, 102n],
        },
      },
      select: {
        telegramMessageId: true,
      },
    });
  });

  it("rejects messages not owned by the user", async () => {
    findMany.mockResolvedValue([]);

    await expect(
      assertOwnedTelegramMessages("user-1", [101]),
    ).rejects.toBeInstanceOf(TelegramResourceOwnershipError);
  });

  it("rejects a batch containing even one unowned message", async () => {
    findMany.mockResolvedValue([
      { telegramMessageId: 101n },
    ]);

    await expect(
      assertOwnedTelegramMessages("user-1", [101, 102]),
    ).rejects.toBeInstanceOf(TelegramResourceOwnershipError);
  });

  it("deduplicates message IDs before querying", async () => {
    findMany.mockResolvedValue([
      { telegramMessageId: 101n },
    ]);

    await expect(
      assertOwnedTelegramMessages("user-1", [101, 101]),
    ).resolves.toBeUndefined();

    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany.mock.calls[0][0].where.telegramMessageId.in).toEqual([
      101n,
    ]);
  });

  it("does not query the database for an empty batch", async () => {
    await expect(
      assertOwnedTelegramMessages("user-1", []),
    ).resolves.toBeUndefined();

    expect(findMany).not.toHaveBeenCalled();
  });

  it("rejects invalid message IDs", async () => {
    await expect(
      assertOwnedTelegramMessages("user-1", [0]),
    ).rejects.toThrow("Invalid Telegram message IDs");

    expect(findMany).not.toHaveBeenCalled();
  });
});