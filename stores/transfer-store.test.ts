import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { useTransfers } from "./transfer-store";
import { uploadFile } from "@/lib/telegram/upload";
import { downloadFile } from "@/lib/telegram/files";
import { touchOpened } from "@/lib/filesystem/fs";
import type { FileEntry } from "@/types";

vi.mock("sonner", () => ({
  toast: {
    error: vi.fn(),
  },
}));

vi.mock("@/lib/filesystem/fs", () => ({
  addUploadedFile: vi.fn(),
  ensureFolderPath: vi.fn(async () => null),
  touchOpened: vi.fn(),
}));

vi.mock("@/lib/telegram/upload", () => ({
  uploadFile: vi.fn(),
}));

vi.mock("@/lib/telegram/files", () => ({
  downloadFile: vi.fn(),
}));

vi.mock("@/lib/storage/db", () => ({
  db: {
    uploads: {},
    files: {},
    folders: {},
    thumbs: {},
  },
}));

describe("Transfer store account isolation", () => {
  beforeEach(() => {
    useTransfers.getState().cancelAll();

    vi.mocked(uploadFile).mockReset();
    vi.mocked(downloadFile).mockReset();
    vi.mocked(touchOpened).mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("aborts old uploads and prevents them from affecting the new account", async () => {
    const signals: AbortSignal[] = [];

    vi.mocked(uploadFile).mockImplementation(
      async (_file, _parentId, options) => {
        const signal = options?.signal;

        if (!signal) {
          throw new Error("Expected an upload AbortSignal.");
        }

        signals.push(signal);

        return new Promise((_, reject) => {
          const onAbort = () => {
            reject(new DOMException("Upload cancelled.", "AbortError"));
          };

          if (signal.aborted) {
            onAbort();
          } else {
            signal.addEventListener("abort", onAbort, { once: true });
          }
        });
      },
    );

    const oldFiles = [
      new File(["old account file 1"], "old-1.txt"),
      new File(["old account file 2"], "old-2.txt"),
      new File(["old account file 3"], "old-3.txt"),
    ];

    useTransfers.getState().enqueueUploads(
      oldFiles.map((file) => ({ file })),
      null,
    );

    await vi.waitFor(() => {
      expect(uploadFile).toHaveBeenCalledTimes(2);
    });

    expect(useTransfers.getState().items).toHaveLength(3);

    expect(
      useTransfers.getState().items.filter(
        (item) => item.status === "running",
      ),
    ).toHaveLength(2);

    expect(
      useTransfers.getState().items.filter(
        (item) => item.status === "queued",
      ),
    ).toHaveLength(1);

    // Simulate switching away from the old account.
    useTransfers.getState().cancelAll();

    expect(signals).toHaveLength(2);
    expect(signals.every((signal) => signal.aborted)).toBe(true);
    expect(useTransfers.getState().items).toHaveLength(0);

    // Start an upload for the new account.
    const newFile = new File(["new account file"], "new-account.txt");

    useTransfers.getState().enqueueUploads([{ file: newFile }], null);

    await vi.waitFor(() => {
      expect(uploadFile).toHaveBeenCalledTimes(3);
    });

    const currentItems = useTransfers.getState().items;

    expect(currentItems).toHaveLength(1);
    expect(currentItems[0]?.name).toBe("new-account.txt");
    expect(currentItems[0]?.status).toBe("running");

    useTransfers.getState().cancelAll();
  });

  it("aborts old downloads and prevents late results from updating the new account", async () => {
    let resolveDownload!: (blob: Blob) => void;
    let downloadSignal: AbortSignal | undefined;

    vi.mocked(downloadFile).mockImplementation(
      async (_entry, options) => {
        downloadSignal = options?.signal;

        return new Promise<Blob>((resolve) => {
          resolveDownload = resolve;
        });
      },
    );

    const entry = {
      id: "old-account-file",
      name: "private-file.txt",
      size: 100,
    } as FileEntry;

    vi.stubGlobal("window", {
      showSaveFilePicker: undefined,
    });

    const downloadPromise = useTransfers.getState().download(entry);

    await vi.waitFor(() => {
      expect(downloadFile).toHaveBeenCalledOnce();
      expect(downloadSignal).toBeDefined();
    });

    // Switch accounts while the download is active.
    useTransfers.getState().cancelAll();

    // Verify cancellation reaches the download operation.
    expect(downloadSignal?.aborted).toBe(true);

    // Simulate a late completion from the old account.
    resolveDownload(new Blob(["downloaded content"]));

    await downloadPromise;

    // Old account metadata must not be updated.
    expect(touchOpened).not.toHaveBeenCalled();

    // Old transfer must not reappear.
    expect(useTransfers.getState().items).toHaveLength(0);
  });
});