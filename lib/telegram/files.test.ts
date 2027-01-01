import { describe, expect, it, vi, beforeEach } from "vitest";
import { downloadFile } from "./files";
import { apiDownload } from "@/lib/api/client";
import type { FileEntry } from "@/types";

vi.mock("@/lib/api/client", () => ({
  apiDownload: vi.fn(),
  apiRequest: vi.fn(),
}));

describe("Telegram download reliability", () => {
  beforeEach(() => {
    vi.mocked(apiDownload).mockReset();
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
