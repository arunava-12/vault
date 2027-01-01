import { describe, expect, it, vi, beforeEach } from "vitest";
import { downloadFile, deleteMessages } from "./files";
import { apiDownload, apiRequest } from "@/lib/api/client";
import type { FileEntry } from "@/types";

vi.mock("@/lib/api/client", () => ({
  apiDownload: vi.fn(),
  apiRequest: vi.fn(),
}));

describe("Telegram download reliability", () => {
  beforeEach(() => {
    vi.mocked(apiDownload).mockReset();
  });

  it("rejects a truncated download and aborts the destination stream", async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        // The file metadata says 100 bytes, but only 3 arrive.
        controller.enqueue(new Uint8Array([1, 2, 3]));
        controller.close();
      },
    });

    vi.mocked(apiDownload).mockResolvedValue(new Response(body));

    const sink = {
      write: vi.fn(async () => {}),
      close: vi.fn(async () => {}),
      abort: vi.fn(async () => {}),
    } as unknown as FileSystemWritableFileStream;

    const entry = {
      id: "truncated-download-test",
      name: "truncated.bin",
      size: 100,
      mime: "application/octet-stream",
      tg: {
        chatId: "me",
        messageId: 456,
      },
    } as FileEntry;

    await expect(downloadFile(entry, { sink })).rejects.toThrow(
      "Incomplete download: expected 100 bytes but received 3.",
    );

    expect(sink.write).toHaveBeenCalledOnce();
    expect(sink.abort).toHaveBeenCalledOnce();
    expect(sink.close).not.toHaveBeenCalled();
  });

  it("aborts the destination stream when a download fails", async () => {
    const streamError = new Error("Simulated network interruption.");

    let sentChunk = false;

    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (!sentChunk) {
          sentChunk = true;
          controller.enqueue(new Uint8Array([1, 2, 3]));
        } else {
          controller.error(streamError);
        }
      },
    });

    vi.mocked(apiDownload).mockResolvedValue(new Response(body));

    const sink = {
      write: vi.fn(async () => {}),
      close: vi.fn(async () => {}),
      abort: vi.fn(async () => {}),
    } as unknown as FileSystemWritableFileStream;

    const entry = {
      id: "download-test",
      name: "test.bin",
      size: 100,
      mime: "application/octet-stream",
      tg: {
        chatId: "me",
        messageId: 123,
      },
    } as FileEntry;

    await expect(downloadFile(entry, { sink })).rejects.toThrow();

    expect(sink.write).toHaveBeenCalled();
    expect(sink.abort).toHaveBeenCalledOnce();
    expect(sink.close).not.toHaveBeenCalled();
  });
});

describe("Telegram deletion reliability", () => {
  beforeEach(() => {
    vi.mocked(apiRequest).mockReset();
  });

  const file = (messageId: number): FileEntry =>
    ({
      id: `file-${messageId}`,
      name: `file-${messageId}.bin`,
      size: 100,
      mime: "application/octet-stream",
      missing: false,
      tg: {
        chatId: "me",
        messageId,
      },
    }) as FileEntry;

  it("skips messages already missing from Telegram", async () => {
    vi.mocked(apiRequest)
      .mockResolvedValueOnce({ missing: [123] })
      .mockResolvedValueOnce({ deleted: 1 });

    await deleteMessages([file(123), file(456)]);

    expect(apiRequest).toHaveBeenCalledTimes(2);

    const deleteCall = vi.mocked(apiRequest).mock.calls[1];

    expect(deleteCall[0]).toBe("/telegram/files/delete");
    expect(JSON.parse(deleteCall[1]!.body as string)).toEqual({
      messageIds: [456],
    });
  });

  it("does not send a delete request when all messages are missing", async () => {
    vi.mocked(apiRequest).mockResolvedValueOnce({
      missing: [123, 456],
    });

    await deleteMessages([file(123), file(456)]);

    expect(apiRequest).toHaveBeenCalledOnce();
    expect(apiRequest).toHaveBeenCalledWith(
      "/telegram/files/verify",
      expect.any(Object),
    );
  });

  it("does not automatically retry a failed destructive request", async () => {
    vi.mocked(apiRequest)
      .mockResolvedValueOnce({ missing: [] })
      .mockRejectedValueOnce(new Error("Network interruption"));

    await expect(deleteMessages([file(123)])).rejects.toThrow(
      "Network interruption",
    );

    expect(apiRequest).toHaveBeenCalledTimes(2);
  });

  it("does not verify or delete files already marked missing", async () => {
    const missingFile = {
      ...file(123),
      missing: true,
    };

    await deleteMessages([missingFile]);

    expect(apiRequest).not.toHaveBeenCalled();
  });
});
