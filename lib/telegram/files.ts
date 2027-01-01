import type { FileEntry } from "@/types";
import { apiDownload, apiRequest } from "@/lib/api/client";
import { TgError, toTgError } from "./errors";
import { withRetry } from "./upload";
import {
  decryptChunk,
  decryptStream,
  chunkCount,
  parseHeader,
  requireFileKey,
} from "@/lib/crypto/file-crypto";


export interface DownloadOpts {
  signal?: AbortSignal;
  onProgress?: (received: number, total: number) => void;
  /** Write chunks here instead of buffering (File System Access API stream). */
  sink?: FileSystemWritableFileStream;
}

/**
 * Download straight from Telegram's DC to the browser.
 * Without a sink the file is assembled as a Blob (memory-bound); with a sink it streams to disk.
 */
async function* responseChunks(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<Uint8Array> {
  const reader = body.getReader();

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) yield value;
    }
  } finally {
    reader.releaseLock();
  }
}

/**
 * Download encrypted bytes through the Vault backend.
 * Decryption remains in the browser; the backend never receives the file key.
 */
export async function downloadFile(
  f: FileEntry,
  { signal, onProgress, sink }: DownloadOpts = {},
): Promise<Blob | null> {
  try {
    const key = f.enc ? requireFileKey() : null;
    const chunks: BlobPart[] = [];
    let received = 0;

    onProgress?.(0, f.size);

    const response = await apiDownload(
      `/telegram/download/${f.tg.messageId}`,
      signal,
    );

    if (!response.body) {
      throw new TgError("NETWORK", "The download response has no file stream.");
    }

    const raw = responseChunks(response.body);
    const source = key && f.enc
      ? decryptStream(key, f.enc, f.size, raw)
      : raw;

    for await (const chunk of source) {
      if (signal?.aborted) {
        throw new TgError("CANCELLED", "Cancelled.");
      }

      if (sink) {
        await sink.write(chunk as Uint8Array<ArrayBuffer>);
      } else {
        chunks.push(chunk as Uint8Array<ArrayBuffer>);
      }

      received += chunk.length;
      onProgress?.(received, f.size);
    }

    // Do not report success if cancellation happened at the end of the stream.
    if (signal?.aborted) {
      throw new TgError("CANCELLED", "Cancelled.");
    }

    // A clean stream termination does not guarantee a complete download.
    if (received !== f.size) {
      throw new TgError(
        "NETWORK",
        `Incomplete download: expected ${f.size} bytes but received ${received}.`,
      );
    }

    if (sink) {
      await sink.close();
      return null;
    }

    return new Blob(chunks, { type: f.mime });
  } catch (error) {
    if (sink) await sink.abort().catch(() => {});
    throw toTgError(error);
  }
}

/** Retrieve a Telegram thumbnail through the Vault backend. */
export async function downloadThumb(f: FileEntry): Promise<Blob | null> {
  try {
    if (f.enc) {
      // The encrypted thumbnail is embedded in the first encrypted file chunk.
      const key = requireFileKey();

      const response = await apiDownload(
        `/telegram/download/${f.tg.messageId}`,
      );

      if (!response.body) return null;

      const reader = response.body.getReader();
      let first: Uint8Array | undefined;

      try {
        const result = await reader.read();
        if (!result.done) first = result.value;
      } finally {
        await reader.cancel().catch(() => {});
        reader.releaseLock();
      }

      if (!first) return null;

      const plain = await decryptChunk(
        key,
        f.enc.nonce,
        0,
        chunkCount(f.enc.headerLen + f.size),
        first as Uint8Array<ArrayBuffer>,
      );

      const thumb = parseHeader(plain).thumb;

      return thumb
        ? new Blob([thumb as Uint8Array<ArrayBuffer>], { type: "image/jpeg" })
        : null;
    }

    const response = await apiDownload(
      `/telegram/thumbnail/${f.tg.messageId}`,
    );

    return new Blob([await response.arrayBuffer()], {
      type: "image/jpeg",
    });
  } catch (error) {
    if (error instanceof Error && "status" in error &&
        (error as { status?: number }).status === 404) {
      return null;
    }
    throw toTgError(error);
  }
}

/** Permanently delete the Telegram messages backing these files. */
export async function deleteMessages(files: FileEntry[]) {
  const ids = [
    ...new Set(
      files
        .filter((f) => f.tg.chatId === "me" && !f.missing)
        .map((f) => f.tg.messageId),
    ),
  ];

  if (!ids.length) return;

  // Check which messages still exist before attempting deletion.
  // This makes a user retry safe after an ambiguous network failure.
  const verification = await withRetry(() =>
    apiRequest<{ missing: number[] }>("/telegram/files/verify", {
      method: "POST",
      body: JSON.stringify({ messageIds: ids }),
    }),
  );

  const missingIds = new Set(verification.missing);
  const remainingIds = ids.filter((id) => !missingIds.has(id));

  // Everything is already deleted.
  if (!remainingIds.length) return;

  // Destructive requests must not be automatically retried.
  // If the response is lost, the next user attempt verifies state again.
  await apiRequest<{ deleted: number }>("/telegram/files/delete", {
    method: "POST",
    body: JSON.stringify({ messageIds: remainingIds }),
  });
}

/** Return the ids of files whose Telegram message is gone or no longer holds a document. */
export async function findMissing(
  files: FileEntry[],
  onProgress?: (done: number, total: number) => void,
): Promise<Set<string>> {
  const missing = new Set<string>();
  const eligible = files.filter((f) => f.tg.chatId === "me");

  for (let i = 0; i < eligible.length; i += 100) {
    const batch = eligible.slice(i, i + 100);

    const result = await withRetry(() =>
      apiRequest<{ missing: number[] }>("/telegram/files/verify", {
        method: "POST",
        body: JSON.stringify({
          messageIds: batch.map((f) => f.tg.messageId),
        }),
      }),
    );

    const missingIds = new Set(result.missing);

    batch.forEach((f) => {
      if (missingIds.has(f.tg.messageId)) missing.add(f.id);
    });

    onProgress?.(Math.min(i + 100, eligible.length), eligible.length);
  }

  return missing;
}
