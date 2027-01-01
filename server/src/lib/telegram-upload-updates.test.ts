import bigInt from "big-integer";
import { Api } from "teleproto";
import { describe, expect, it, vi } from "vitest";
import { findMessageIdForRandomId } from "./telegram-upload-updates";

describe("findMessageIdForRandomId", () => {
  it("returns the message ID for the matching random ID", () => {
    const updates = [
      new Api.UpdateMessageID({
        id: 123,
        randomId: bigInt("987654321"),
      }),
    ];

    expect(
      findMessageIdForRandomId(updates, "987654321"),
    ).toBe(123);
  });

  it("does not match an unrelated random ID", () => {
    const updates = [
      new Api.UpdateMessageID({
        id: 123,
        randomId: bigInt("987654321"),
      }),
    ];

    expect(
      findMessageIdForRandomId(updates, "111111111"),
    ).toBeUndefined();
  });

  it("ignores unrelated update types", () => {
    const updates = [
      new Api.UpdateDeleteMessages({
        messages: [123],
        pts: 1,
        ptsCount: 1,
      }),
    ];

    expect(
      findMessageIdForRandomId(updates, "987654321"),
    ).toBeUndefined();
  });

  it("returns undefined when no updates are present", () => {
    expect(
      findMessageIdForRandomId([], "987654321"),
    ).toBeUndefined();
  });
});

import { isRandomIdDuplicateError } from "./telegram-upload-updates";

describe("isRandomIdDuplicateError", () => {
  it("recognises Telegram RANDOM_ID_DUPLICATE errors", () => {
    expect(
      isRandomIdDuplicateError({
        errorMessage: "RANDOM_ID_DUPLICATE",
      }),
    ).toBe(true);
  });

  it("does not classify unrelated Telegram errors as duplicates", () => {
    expect(
      isRandomIdDuplicateError({
        errorMessage: "FILE_PARTS_INVALID",
      }),
    ).toBe(false);
  });

  it("rejects unknown error formats", () => {
    expect(isRandomIdDuplicateError(new Error("Network failure"))).toBe(
      false,
    );
    expect(isRandomIdDuplicateError(null)).toBe(false);
  });
});

import { retryRandomIdDuplicate } from "./telegram-upload-updates";

describe("retryRandomIdDuplicate", () => {
  it("retries duplicate errors and returns the successful result", async () => {
    const operation = vi
      .fn()
      .mockRejectedValueOnce({ errorMessage: "RANDOM_ID_DUPLICATE" })
      .mockRejectedValueOnce({ errorMessage: "RANDOM_ID_DUPLICATE" })
      .mockResolvedValue("success");

    const wait = vi.fn().mockResolvedValue(undefined);

    await expect(
      retryRandomIdDuplicate(operation, wait),
    ).resolves.toBe("success");

    expect(operation).toHaveBeenCalledTimes(3);
    expect(wait.mock.calls).toEqual([[500], [1000]]);
  });

  it("does not retry unrelated errors", async () => {
    const error = { errorMessage: "FILE_PARTS_INVALID" };
    const operation = vi.fn().mockRejectedValue(error);
    const wait = vi.fn().mockResolvedValue(undefined);

    await expect(
      retryRandomIdDuplicate(operation, wait),
    ).rejects.toBe(error);

    expect(operation).toHaveBeenCalledTimes(1);
    expect(wait).not.toHaveBeenCalled();
  });

  it("stops after the configured maximum attempts", async () => {
    const error = { errorMessage: "RANDOM_ID_DUPLICATE" };
    const operation = vi.fn().mockRejectedValue(error);
    const wait = vi.fn().mockResolvedValue(undefined);

    await expect(
      retryRandomIdDuplicate(operation, wait, 4),
    ).rejects.toBe(error);

    expect(operation).toHaveBeenCalledTimes(4);
    expect(wait).toHaveBeenCalledTimes(3);
  });
});
