import { beforeEach, describe, expect, it, vi } from "vitest";
import { uploadFile } from "./upload";
import { apiRequest, apiRequestBinary } from "@/lib/api/client";
import { TgError } from "./errors";
import type { UploadResumeRecord } from "@/types";

const mocks = vi.hoisted(() => ({
  records: new Map<string, UploadResumeRecord>(),
}));

vi.mock("@/lib/storage/db", () => ({
  db: {
    uploads: {
      get: vi.fn(async (key: string) => mocks.records.get(key)),
      put: vi.fn(async (record: UploadResumeRecord) => {
        mocks.records.set(record.key, record);
      }),
      delete: vi.fn(async (key: string) => {
        mocks.records.delete(key);
      }),
    },
  },
}));

vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async () => ({
    tg: { id: "telegram-file" },
  })),
  apiRequestBinary: vi.fn(async () => ({
    saved: true,
  })),
}));

vi.mock("./client", () => ({
  getAccount: () => null,
}));

vi.mock("@/lib/utils/thumbs", () => ({
  hasThumbKind: () => false,
  makeThumb: vi.fn(),
}));

vi.mock("@/lib/crypto/file-crypto", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/crypto/file-crypto")>();

  return {
    ...actual,
    requireFileKey: vi.fn(() => ({}) as CryptoKey),
    encryptChunk: vi.fn(async () => new Uint8Array([1, 2, 3])),
  };
});

const createLargeFile = (content: number) =>
  new File(
    [new Uint8Array(10 * 1024 * 1024 + 1024).fill(content)],
    "sample.bin",
    { lastModified: 123456789 },
  );

const extractFileId = (url: string) => {
  const match = url.match(/\/telegram\/upload\/([^/]+)\//);
  return match?.[1];
};

describe("Telegram upload resume", () => {
  beforeEach(() => {
    mocks.records.clear();

    vi.mocked(apiRequestBinary).mockReset();
    vi.mocked(apiRequestBinary).mockResolvedValue({
      saved: true,
    });

    vi.mocked(apiRequest).mockReset();
    vi.mocked(apiRequest).mockResolvedValue({
      tg: { id: "telegram-file" },
    } as never);
  });

  it("resumes an interrupted upload of the same file", async () => {
    const file = createLargeFile(10);
    const uploadedIds: string[] = [];

    vi.mocked(apiRequestBinary).mockImplementation(async (url) => {
      uploadedIds.push(extractFileId(String(url)) ?? "");
      throw new TgError("CANCELLED", "Simulated interruption.");
    });

    await expect(uploadFile(file, null)).rejects.toThrow();

    expect(mocks.records.size).toBe(1);

    const checkpoint = [...mocks.records.values()][0];
    expect(checkpoint?.fingerprint).toBeTruthy();

    vi.mocked(apiRequestBinary).mockImplementation(async (url) => {
      uploadedIds.push(extractFileId(String(url)) ?? "");
      return { saved: true };
    });

    await uploadFile(file, null);

    expect(uploadedIds.length).toBeGreaterThan(1);
    expect(new Set(uploadedIds).size).toBe(1);
    expect(mocks.records.size).toBe(0);
  });

  it("does not reuse a checkpoint when file contents change", async () => {
    const originalFile = createLargeFile(10);
    const changedFile = createLargeFile(20);

    const uploadedIds: string[] = [];

    vi.mocked(apiRequestBinary).mockImplementation(async (url) => {
      uploadedIds.push(extractFileId(String(url)) ?? "");
      throw new TgError("CANCELLED", "Simulated interruption.");
    });

    await expect(uploadFile(originalFile, null)).rejects.toThrow();

    expect(mocks.records.size).toBe(1);

    const originalCheckpoint = [...mocks.records.values()][0];
    expect(originalCheckpoint).toBeDefined();

    vi.mocked(apiRequestBinary).mockImplementation(async (url) => {
      uploadedIds.push(extractFileId(String(url)) ?? "");
      return { saved: true };
    });

    await uploadFile(changedFile, null);

    expect(uploadedIds.length).toBeGreaterThan(1);

    // Different file contents must use a different Telegram file ID.
    expect(new Set(uploadedIds).size).toBe(2);

    // The old checkpoint remains under its original fingerprint.
    expect(mocks.records.size).toBe(1);
    expect([...mocks.records.values()][0]?.fileId).toBe(
      originalCheckpoint?.fileId,
    );
  });

  it("removes the checkpoint after a successful upload", async () => {
    const file = createLargeFile(30);

    await uploadFile(file, null);

    expect(apiRequest).toHaveBeenCalled();
    expect(mocks.records.size).toBe(0);
  });

  it("stops scheduling upload parts after cancellation and preserves completed parts", async () => {
    const file = createLargeFile(40);
    const controller = new AbortController();
    let requests = 0;

    vi.mocked(apiRequestBinary).mockImplementation(async () => {
      requests++;

      // Simulate cancellation while the first batch is in flight.
      if (requests === 1) {
        controller.abort();
      }

      return { saved: true };
    });

    await expect(
      uploadFile(file, null, { signal: controller.signal }),
    ).rejects.toThrow("Cancelled.");

    // At most the initial four parallel workers should have started requests.
    expect(requests).toBeGreaterThan(0);
    expect(requests).toBeLessThanOrEqual(4);

    // The interrupted upload must retain its recovery checkpoint.
    expect(mocks.records.size).toBe(1);

    const checkpoint = [...mocks.records.values()][0];

    // Successfully completed in-flight parts must remain recorded.
    expect(checkpoint?.doneParts.length).toBeGreaterThan(0);
    expect(checkpoint?.doneParts.length).toBeLessThanOrEqual(4);
  });
});
