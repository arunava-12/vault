import { Buffer } from "buffer";
import { db } from "@/lib/storage/db";
import type { FileEntry, ID, TelegramRef } from "@/types";
import { getAccount } from "./client";
import { apiRequest, apiRequestBinary } from "@/lib/api/client";
import { isRetryable, TgError, toTgError } from "./errors";
import { hasThumbKind, makeThumb } from "@/lib/utils/thumbs";
import {
  buildHeader,
  chunkCount,
  encryptChunk,
  encryptedSize,
  ENC_PART,
  newNonce,
  parseHeader,
  PLAIN_CHUNK,
  requireFileKey,
} from "@/lib/crypto/file-crypto";

/** Telegram limits: 512 KB parts; 4000 parts (≈2000 MB) or 8000 with Premium. Files >10 MB must use SaveBigFilePart. */
export const PART_SIZE = ENC_PART;
const BIG_FILE_THRESHOLD = 10 * 1024 * 1024;
const PARALLEL_PARTS = 4;
const MAX_ATTEMPTS = 8;

/** Generate a positive Telegram-compatible 64-bit file identifier. */
function generateFileId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  bytes[0] &= 0x7f;

  let value = BigInt(0);
  for (const byte of bytes) {
    value = (value << BigInt(8)) | BigInt(byte);
  }

  return (value === BigInt(0) ? BigInt(1) : value).toString();
}

export function maxFileSize(premium = getAccount()?.premium ?? false) {
  return (premium ? 8000 : 4000) * PART_SIZE;
}

export interface UploadProgress {
  sent: number;
  total: number;
}

export interface UploadResult {
  tg: TelegramRef;
  /** Grid thumbnail (also stored encrypted inside the uploaded file). */
  thumb: Blob | null;
  enc: NonNullable<FileEntry["enc"]>;
}

/**
 * Generate a SHA-256 fingerprint using samples from the beginning,
 * middle and end of the file without loading the entire file into memory.
 */
async function getFileFingerprint(file: File): Promise<string> {
  const sampleSize = 64 * 1024;

  const positions = [
    0,
    Math.max(0, Math.floor((file.size - sampleSize) / 2)),
    Math.max(0, file.size - sampleSize),
  ];

  const uniquePositions = [...new Set(positions)];

  const samples = await Promise.all(
    uniquePositions.map(async (position) => {
      return new Uint8Array(
        await file
          .slice(position, Math.min(file.size, position + sampleSize))
          .arrayBuffer(),
      );
    }),
  );

  const metadata = new TextEncoder().encode(
    `${file.name}\0${file.size}\0${file.lastModified}\0`,
  );

  const combined = new Uint8Array(
    metadata.length +
      samples.reduce((total, sample) => total + sample.length, 0),
  );

  let offset = 0;

  combined.set(metadata, offset);
  offset += metadata.length;

  for (const sample of samples) {
    combined.set(sample, offset);
    offset += sample.length;
  }

  const digest = await crypto.subtle.digest("SHA-256", combined);

  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/** Identify an upload using file metadata, content fingerprint and destination. */
const resumeKey = (file: File, parentId: ID | null, fingerprint: string) =>
  `${file.name}|${file.size}|${file.lastModified}|${parentId ?? "root"}|${fingerprint}`;

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new TgError("CANCELLED", "Cancelled."));
      return;
    }

    const cleanup = () => {
      signal?.removeEventListener("abort", onAbort);
      clearTimeout(timer);
    };

    const onAbort = () => {
      cleanup();
      reject(new TgError("CANCELLED", "Cancelled."));
    };

    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);

    signal?.addEventListener("abort", onAbort, { once: true });
  });

const waitOnline = (signal?: AbortSignal) => {
  if (typeof navigator === "undefined" || navigator.onLine) {
    return Promise.resolve();
  }

  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new TgError("CANCELLED", "Cancelled."));
      return;
    }

    const cleanup = () => {
      window.removeEventListener("online", onOnline);
      signal?.removeEventListener("abort", onAbort);
    };

    const onOnline = () => {
      cleanup();
      resolve();
    };

    const onAbort = () => {
      cleanup();
      reject(new TgError("CANCELLED", "Cancelled."));
    };

    window.addEventListener("online", onOnline, { once: true });
    signal?.addEventListener("abort", onAbort, { once: true });
  });
};

/** Run `fn` with retries for network errors and rate limits (exponential backoff, honours FLOOD_WAIT). */
export async function withRetry<T>(
  fn: () => Promise<T>,
  signal?: AbortSignal,
  onWait?: (msg: string) => void,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    if (signal?.aborted) throw new TgError("CANCELLED", "Cancelled.");

    try {
      return await fn();
    } catch (e) {
      const err = toTgError(e);

      if (!isRetryable(err) || attempt >= MAX_ATTEMPTS) throw err;

      await waitOnline(signal);

      const delay =
        err.code === "FLOOD_WAIT" && err.seconds
          ? err.seconds * 1000 + 500
          : Math.min(30_000, 1000 * 2 ** (attempt - 1));

      onWait?.(
        err.code === "FLOOD_WAIT"
          ? `Rate limited, waiting ${Math.ceil(delay / 1000)}s`
          : `Retrying (${attempt}/${MAX_ATTEMPTS - 1})…`,
      );

      await sleep(delay, signal);
    }
  }
}

/**
 * Encrypt a browser File and upload it to Saved Messages as an opaque document.
 * Parts are sent with bounded parallelism; completed part numbers, the file nonce,
 * header and fingerprint are persisted so that re-selecting the same file after
 * a reload resumes instead of restarting.
 */
export async function uploadFile(
  file: File,
  parentId: ID | null,
  opts: {
    signal?: AbortSignal;
    onProgress?: (p: UploadProgress) => void;
    onStatus?: (s: string) => void;
  } = {},
): Promise<UploadResult> {
  const fileKey = requireFileKey();
  const { signal, onProgress, onStatus } = opts;

  // Keep this upload bound to the database active when it started.
  const uploadDb = db;

  if (file.size === 0) {
    throw new TgError("UNKNOWN", "Telegram does not accept empty files.");
  }

  const fingerprint = await getFileFingerprint(file);
  const key = resumeKey(file, parentId, fingerprint);

  // Reuse the saved encrypted header when resuming.
  const savedRecord = await uploadDb.uploads.get(key);

  // Never reuse encryption state from a checkpoint with a different fingerprint.
  const prior =
    savedRecord?.fingerprint === fingerprint ? savedRecord : undefined;

  let nonce = prior?.nonce;
  let header = prior?.header;

  if (!nonce || !header) {
    onStatus?.("Preparing…");

    const thumbnail = hasThumbKind(file.name, file.type)
      ? await makeThumb(file, file.name, file.type)
      : null;

    header = buildHeader(
      thumbnail ? new Uint8Array(await thumbnail.arrayBuffer()) : null,
    );

    nonce = newNonce();
  }

  const thumbBytes = parseHeader(header).thumb;

  const thumb = thumbBytes
    ? new Blob([thumbBytes as Uint8Array<ArrayBuffer>], {
        type: "image/jpeg",
      })
    : null;

  const plainLen = header.length + file.size;
  const encSize = encryptedSize(plainLen);

  if (encSize > maxFileSize()) {
    throw new TgError(
      "FILE_TOO_BIG",
      `File exceeds Telegram's limit of ${Math.round(maxFileSize() / 1024 / 1024)} MB for this account.`,
    );
  }

  const totalParts = chunkCount(plainLen);
  const isBig = encSize > BIG_FILE_THRESHOLD;
  const plain = new Blob([header, file]);

  // Telegram only sees a random name and a generic type.
  const tgName =
    prior?.tgName ??
    `${[...crypto.getRandomValues(new Uint8Array(8))]
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("")}.bin`;

  for (let restart = 0; restart < 2; restart++) {
    // Resume only applies to big files: small-file parts are cheap to resend.
    const saved = isBig && restart === 0 ? prior : undefined;

    const usable =
      saved &&
      saved.fingerprint === fingerprint &&
      saved.partSize === PART_SIZE &&
      saved.totalParts === totalParts &&
      saved.nonce === nonce;

    const fileId = usable ? saved.fileId : generateFileId();
    const done = new Set<number>(usable ? saved.doneParts : []);

    if (usable && done.size) {
      onStatus?.(`Resuming from part ${done.size}/${totalParts}`);
    }

    const report = () =>
      onProgress?.({
        sent: Math.min(file.size, done.size * PLAIN_CHUNK),
        total: file.size,
      });

    report();

    let lastPersist = 0;
    let persistQueue: Promise<void> = Promise.resolve();

    const persist = (force = false): Promise<void> => {
      persistQueue = persistQueue
        .catch(() => undefined)
        .then(async () => {
          if (!isBig || (!force && Date.now() - lastPersist < 1000)) {
            return;
          }

          lastPersist = Date.now();

          await uploadDb.uploads.put({
            key,
            fingerprint,
            fileId: fileId.toString(),
            tgName,
            partSize: PART_SIZE,
            totalParts,
            doneParts: [...done],
            parentId,
            updatedAt: Date.now(),
            nonce,
            header,
          });
        });

      return persistQueue;
    };

    // Persist upload identity before sending the first chunk.
    await persist(true);

    const queue = Array.from(
      { length: totalParts },
      (_, index) => index,
    ).filter((index) => !done.has(index));

    const worker = async () => {
      for (let i = queue.shift(); i !== undefined; i = queue.shift()) {
        const part = i;

        const chunk = new Uint8Array(
          await plain
            .slice(part * PLAIN_CHUNK, (part + 1) * PLAIN_CHUNK)
            .arrayBuffer(),
        );

        const bytes = Buffer.from(
          await encryptChunk(fileKey, nonce, part, totalParts, chunk),
        );

        await withRetry(
          async () => {
            const body = bytes.buffer.slice(
              bytes.byteOffset,
              bytes.byteOffset + bytes.byteLength,
            ) as ArrayBuffer;

            const result = await apiRequestBinary<{ saved: boolean }>(
              `/telegram/upload/${encodeURIComponent(fileId)}/${part}?totalParts=${totalParts}&isBig=${isBig}`,
              body,
              signal,
            );

            if (!result.saved) {
              throw new TgError("UNKNOWN", `Telegram refused part ${part}.`);
            }
          },
          signal,
          onStatus,
        );

        done.add(part);
        report();

        await persist();
      }
    };

    try {
      const results = await Promise.allSettled(
        Array.from({ length: Math.min(PARALLEL_PARTS, queue.length) }, worker),
      );

      const failed = results.find(
        (result): result is PromiseRejectedResult =>
          result.status === "rejected",
      );

      if (failed) {
        throw failed.reason;
      }
    } catch (e) {
      await persist(true);
      throw toTgError(e);
    }

    await persist(true);

    try {
      onStatus?.("Finalizing…");

      const result = await withRetry(
        () =>
          apiRequest<{ tg: TelegramRef }>("/telegram/upload/finalize", {
            method: "POST",
            body: JSON.stringify({
              fileId,
              totalParts,
              fileName: tgName,
              isBig,
            }),
            signal,
          }),
        signal,
        onStatus,
      );

      await uploadDb.uploads.delete(key);

      return {
        tg: result.tg,
        thumb,
        enc: {
          v: 1,
          nonce,
          headerLen: header.length,
        },
      };
    } catch (e) {
      const message = (e as { errorMessage?: string }).errorMessage ?? "";

      // Telegram discarded stored parts — start over once with a fresh file ID.
      if (
        /^FILE_PART_\d+_MISSING$|FILE_PARTS_INVALID/.test(message) &&
        restart === 0 &&
        usable
      ) {
        onStatus?.("Saved parts expired on Telegram — restarting upload");
        continue;
      }

      throw toTgError(e);
    }
  }

  throw new TgError("UNKNOWN", "Upload failed.");
}
