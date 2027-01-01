import bigInt from "big-integer";
import { randomBytes } from "node:crypto";
import { Api, type TelegramClient } from "teleproto";
import { createTelegramClient } from "./telegram-client";
import {
  persistTelegramAccount,
  getTelegramAccount,
  getTelegramSession,
  deleteTelegramAccount,
} from "./telegram-persistence";
import { PassThrough } from "node:stream";
import { once } from "node:events";
import { prisma } from "../plugins/prisma";

const LOGIN_TIMEOUT_MS = 5 * 60 * 1000;
const CLEANUP_INTERVAL_MS = 60 * 1000;

interface PendingLogin {
  client: TelegramClient;
  phone: string;
  phoneCodeHash: string;
  expiresAt: number;
  requiresPassword: boolean;
}

const pendingLogins = new Map<string, PendingLogin>();
const activeClients = new Map<string, TelegramClient>();

// Serialize Telegram operations independently for each Vault user.
const userOperations = new Map<string, Promise<void>>();

async function withUserLock<T>(
  userId: string,
  operation: () => Promise<T>,
): Promise<T> {
  const previous = userOperations.get(userId) ?? Promise.resolve();

  let release!: () => void;

  const current = new Promise<void>((resolve) => {
    release = resolve;
  });

  userOperations.set(userId, current);

  await previous;

  try {
    return await operation();
  } finally {
    release();

    if (userOperations.get(userId) === current) {
      userOperations.delete(userId);
    }
  }
}

function getCredentials() {
  return {
    apiId: Number(process.env.TELEGRAM_API_ID),
    apiHash: process.env.TELEGRAM_API_HASH!,
  };
}

function isRpcError(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "errorMessage" in error &&
    error.errorMessage === code
  );
}

async function discardLogin(userId: string) {
  const login = pendingLogins.get(userId);

  if (login) {
    pendingLogins.delete(userId);
    await login.client.disconnect().catch(() => {});
  }
}

async function cleanupExpiredLogins() {
  const now = Date.now();

  for (const [userId, login] of pendingLogins.entries()) {
    if (login.expiresAt <= now) {
      pendingLogins.delete(userId);
      await login.client.disconnect().catch(() => {});
    }
  }
}

// Automatically clean up expired Telegram login challenges.
const cleanupTimer = setInterval(() => {
  void cleanupExpiredLogins();
}, CLEANUP_INTERVAL_MS);

cleanupTimer.unref();

async function completeLogin(userId: string, login: PendingLogin) {
  try {
    const telegramUser = await login.client.getMe();
    const sessionString = login.client.session.save();

    if (typeof sessionString !== "string" || !sessionString) {
      throw new Error("Unable to save Telegram session");
    }

    const account = await persistTelegramAccount(
      userId,
      telegramUser,
      sessionString,
      login.phone,
    );

    pendingLogins.delete(userId);
    activeClients.set(userId, login.client);

    return {
      authenticated: true as const,
      account,
    };
  } catch (error) {
    if (pendingLogins.get(userId) === login) {
      pendingLogins.delete(userId);
    }

    await login.client.disconnect().catch(() => {});
    throw error;
  }
}

// Internal login-start implementation.
async function startTelegramLoginInternal(userId: string, phone: string) {
  if (!userId || !phone) {
    throw new Error("User ID and phone number are required");
  }

  await discardLogin(userId);

  const existingClient = activeClients.get(userId);

  if (existingClient) {
    activeClients.delete(userId);
    await existingClient.disconnect().catch(() => {});
  }

  const client = createTelegramClient();

  try {
    await client.connect();

    const result = await client.sendCode(getCredentials(), phone);

    pendingLogins.set(userId, {
      client,
      phone,
      phoneCodeHash: result.phoneCodeHash,
      expiresAt: Date.now() + LOGIN_TIMEOUT_MS,
      requiresPassword: false,
    });

    return {
      isCodeViaApp: result.isCodeViaApp,
      expiresIn: LOGIN_TIMEOUT_MS / 1000,
    };
  } catch (error) {
    await client.disconnect().catch(() => {});
    throw error;
  }
}

export async function startTelegramLogin(userId: string, phone: string) {
  return withUserLock(userId, () => startTelegramLoginInternal(userId, phone));
}

// Internal OTP verification implementation.
async function verifyTelegramCodeInternal(userId: string, code: string) {
  const login = pendingLogins.get(userId);

  if (!login || login.expiresAt <= Date.now()) {
    await discardLogin(userId);
    throw new Error("Telegram login expired. Please try again.");
  }

  try {
    const authorization = await login.client.invoke(
      new Api.auth.SignIn({
        phoneNumber: login.phone,
        phoneCodeHash: login.phoneCodeHash,
        phoneCode: code,
      }),
    );

    if (authorization instanceof Api.auth.AuthorizationSignUpRequired) {
      await discardLogin(userId);

      throw new Error(
        "This Telegram account requires signup, which Vault does not support.",
      );
    }

    if (!(authorization instanceof Api.auth.Authorization)) {
      throw new Error("Unexpected Telegram authorization response");
    }

    return await completeLogin(userId, login);
  } catch (error) {
    if (isRpcError(error, "SESSION_PASSWORD_NEEDED")) {
      login.requiresPassword = true;

      return {
        authenticated: false as const,
        requiresPassword: true,
      };
    }

    throw error;
  }
}

export async function verifyTelegramCode(userId: string, code: string) {
  return withUserLock(userId, () => verifyTelegramCodeInternal(userId, code));
}

// Internal 2FA verification implementation.
async function verifyTelegramPasswordInternal(
  userId: string,
  password: string,
) {
  const login = pendingLogins.get(userId);

  if (!login || login.expiresAt <= Date.now()) {
    await discardLogin(userId);
    throw new Error("Telegram login expired. Please try again.");
  }

  if (!login.requiresPassword) {
    throw new Error("Telegram 2FA password is not currently required");
  }

  let authError: unknown;

  try {
    const user = await login.client.signInWithPassword(getCredentials(), {
      password: async () => password,
      onError: async (error) => {
        authError = error;
        return true;
      },
    });

    if (!user) {
      throw new Error("Telegram authentication failed");
    }

    return await completeLogin(userId, login);
  } catch (error) {
    throw authError ?? error;
  }
}

export async function verifyTelegramPassword(userId: string, password: string) {
  return withUserLock(userId, () =>
    verifyTelegramPasswordInternal(userId, password),
  );
}

export function getActiveTelegramClient(userId: string) {
  return activeClients.get(userId);
}

const FILE_KEY_PREFIX = "vault-key:v1:";

/**
 * Run an operation using the user's restored Telegram client.
 * Operations are serialized per user to protect the shared client.
 */
export async function runTelegramOperation<T>(
  userId: string,
  operation: (client: TelegramClient) => Promise<T>,
): Promise<T> {
  return withUserLock(userId, async () => {
    const client = await getOrRestoreTelegramClient(userId);
    return operation(client);
  });
}

export async function saveTelegramFilePart(
  userId: string,
  input: {
    fileId: string;
    part: number;
    totalParts: number;
    bytes: Buffer;
    isBig: boolean;
  },
): Promise<boolean> {
  return runTelegramOperation(userId, async (client) => {
    const upload = await prisma.telegramUpload.upsert({
      where: {
        userId_fileId: {
          userId,
          fileId: input.fileId,
        },
      },
      create: {
        userId,
        fileId: input.fileId,
        totalParts: input.totalParts,
        fileName: "",
        isBig: input.isBig,
        status: "UPLOADING",
      },
      update: {},
    });

    if (
      upload.totalParts !== input.totalParts ||
      upload.isBig !== input.isBig
    ) {
      throw new Error("UPLOAD_CONFIGURATION_MISMATCH");
    }

    if (upload.status !== "UPLOADING") {
      throw new Error("UPLOAD_NOT_ACCEPTING_CHUNKS");
    }

    const fileId = bigInt(input.fileId);

    if (input.isBig) {
      return client.invoke(
        new Api.upload.SaveBigFilePart({
          fileId,
          filePart: input.part,
          fileTotalParts: input.totalParts,
          bytes: input.bytes,
        }),
      );
    }

    return client.invoke(
      new Api.upload.SaveFilePart({
        fileId,
        filePart: input.part,
        bytes: input.bytes,
      }),
    );
  });
}

/**
 * Finalize uploaded ciphertext parts as a document in Telegram Saved Messages.
 * Persists the Telegram randomId so retries reuse the same identifier.
 */
export async function finalizeTelegramFileUpload(
  userId: string,
  input: {
    fileId: string;
    totalParts: number;
    fileName: string;
    isBig: boolean;
  },
) {
  return runTelegramOperation(userId, async (client) => {
    const fileId = bigInt(input.fileId);

    // Generate a candidate ID. It is persisted only if the upload
    // does not already have one.
    let generatedRandomId = bigInt(randomBytes(8).toString("hex"), 16).and(
      bigInt("9223372036854775807"),
    );

    if (generatedRandomId.equals(bigInt(0))) {
      generatedRandomId = bigInt(1);
    }

    // Retrieve or create the upload record.
    const upload = await prisma.telegramUpload.upsert({
      where: {
        userId_fileId: {
          userId,
          fileId: input.fileId,
        },
      },
      create: {
        userId,
        fileId: input.fileId,
        totalParts: input.totalParts,
        fileName: input.fileName,
        isBig: input.isBig,
        randomId: generatedRandomId.toString(),
        status: "UPLOADING",
      },
      update: {},
    });

    // Validate immutable upload configuration.
    if (
      upload.totalParts !== input.totalParts ||
      upload.isBig !== input.isBig
    ) {
      throw new Error("Upload configuration mismatch");
    }

    // Reject a different filename if finalization was already initialized.
    if (upload.fileName && upload.fileName !== input.fileName) {
      throw new Error("Upload filename mismatch");
    }

    // Initialize the filename and randomId only when they are missing.
    // Conditional updates prevent replacing a previously persisted randomId.
    await prisma.telegramUpload.updateMany({
      where: {
        id: upload.id,
        fileName: "",
      },
      data: {
        fileName: input.fileName,
      },
    });

    await prisma.telegramUpload.updateMany({
      where: {
        id: upload.id,
        randomId: null,
      },
      data: {
        randomId: generatedRandomId.toString(),
      },
    });

    // Reload the persisted values. Never use the newly generated candidate
    // if another request already initialized the record.
    const currentUpload = await prisma.telegramUpload.findUnique({
      where: { id: upload.id },
    });

    if (
      !currentUpload ||
      currentUpload.fileName !== input.fileName ||
      !currentUpload.randomId
    ) {
      throw new Error("Unable to initialize upload finalization state");
    }

    // Return the previously finalized document instead of sending again.
    if (
      currentUpload.status === "COMPLETED" &&
      currentUpload.telegramMessageId !== null
    ) {
      const messages = await client.getMessages("me", {
        ids: [Number(currentUpload.telegramMessageId)],
      });

      const message = messages[0];

      if (
        !(message instanceof Api.Message) ||
        !(message.media instanceof Api.MessageMediaDocument) ||
        !(message.media.document instanceof Api.Document)
      ) {
        throw new Error("Previously uploaded Telegram document is unavailable");
      }

      const document = message.media.document;

      return {
        tg: {
          chatId: "me",
          messageId: message.id,
          documentId: document.id.toString(),
          accessHash: document.accessHash.toString(),
          dcId: document.dcId,
        },
      };
    }

    // Recover a Telegram message if a previous finalization attempt
    // succeeded remotely but failed before its message ID was persisted.
    if (currentUpload.status === "FINALIZING") {
      for await (const message of client.iterMessages("me", {
        filter: new Api.InputMessagesFilterDocument(),
        limit: 100,
      })) {
        if (
          !(message instanceof Api.Message) ||
          !(message.media instanceof Api.MessageMediaDocument) ||
          !(message.media.document instanceof Api.Document)
        ) {
          continue;
        }

        const document = message.media.document;

        const filenameMatches = document.attributes.some(
          (attribute) =>
            attribute instanceof Api.DocumentAttributeFilename &&
            attribute.fileName === currentUpload.fileName,
        );

        if (!filenameMatches) continue;

        await prisma.telegramUpload.update({
          where: { id: currentUpload.id },
          data: {
            status: "COMPLETED",
            telegramMessageId: BigInt(message.id),
          },
        });

        return {
          tg: {
            chatId: "me",
            messageId: message.id,
            documentId: document.id.toString(),
            accessHash: document.accessHash.toString(),
            dcId: document.dcId,
          },
        };
      }
    }

    // Mark the upload as finalizing before contacting Telegram.
    await prisma.telegramUpload.update({
      where: { id: currentUpload.id },
      data: { status: "FINALIZING" },
    });

    const uploadedFile = input.isBig
      ? new Api.InputFileBig({
          id: fileId,
          parts: input.totalParts,
          name: input.fileName,
        })
      : new Api.InputFile({
          id: fileId,
          parts: input.totalParts,
          name: input.fileName,
          md5Checksum: "",
        });

    // Reuse the persisted randomId on every retry.
    const randomId = bigInt(currentUpload.randomId);

    const updates = await client.invoke(
      new Api.messages.SendMedia({
        peer: new Api.InputPeerSelf(),
        media: new Api.InputMediaUploadedDocument({
          file: uploadedFile,
          mimeType: "application/octet-stream",
          attributes: [
            new Api.DocumentAttributeFilename({
              fileName: input.fileName,
            }),
          ],
          forceFile: true,
        }),
        message: "",
        randomId,
      }),
    );

    const list =
      updates instanceof Api.Updates || updates instanceof Api.UpdatesCombined
        ? updates.updates
        : [];

    for (const update of list) {
      if (
        (update instanceof Api.UpdateNewMessage ||
          update instanceof Api.UpdateNewChannelMessage) &&
        update.message instanceof Api.Message
      ) {
        const media = update.message.media;

        const document =
          media instanceof Api.MessageMediaDocument &&
          media.document instanceof Api.Document
            ? media.document
            : undefined;

        if (!document) continue;

        // Persist the Telegram message reference.
        await prisma.telegramUpload.update({
          where: { id: currentUpload.id },
          data: {
            status: "COMPLETED",
            telegramMessageId: BigInt(update.message.id),
          },
        });

        return {
          tg: {
            chatId: "me",
            messageId: update.message.id,
            documentId: document.id.toString(),
            accessHash: document.accessHash.toString(),
            dcId: document.dcId,
          },
        };
      }
    }

    throw new Error(
      "Upload finished but Telegram did not return the new message.",
    );
  });
}

/**
 * Permanently delete Vault-managed messages from the user's Telegram Saved Messages.
 * Only completed uploads owned by the authenticated user may be deleted.
 */
export async function deleteTelegramMessages(
  userId: string,
  messageIds: number[],
): Promise<void> {
  const ids = [...new Set(messageIds)];

  if (ids.some((id) => !Number.isSafeInteger(id) || id <= 0)) {
    throw new Error("Invalid Telegram message IDs");
  }

  if (ids.length === 0) return;

  // Verify ownership before performing any destructive Telegram operation.
  const ownedUploads = await prisma.telegramUpload.findMany({
    where: {
      userId,
      status: "COMPLETED",
      telegramMessageId: {
        in: ids.map((id) => BigInt(id)),
      },
    },
    select: {
      telegramMessageId: true,
    },
  });

  const ownedIds = new Set(
    ownedUploads
      .map((upload) => upload.telegramMessageId)
      .filter((id): id is bigint => id !== null)
      .map((id) => id.toString()),
  );

  const unauthorizedIds = ids.filter((id) => !ownedIds.has(id.toString()));

  if (unauthorizedIds.length > 0) {
    throw new Error("One or more Telegram messages are not owned by this user");
  }

  // Only delete after the entire batch has passed ownership verification.
  for (let i = 0; i < ids.length; i += 100) {
    const batch = ids.slice(i, i + 100);

    await runTelegramOperation(userId, async (client) => {
      await client.invoke(
        new Api.messages.DeleteMessages({
          id: batch,
          revoke: true,
        }),
      );
    });
  }
}

/**
 * Return Telegram message IDs that are missing or no longer contain documents.
 */
export async function findMissingTelegramMessages(
  userId: string,
  messageIds: number[],
): Promise<number[]> {
  const missing: number[] = [];

  for (let i = 0; i < messageIds.length; i += 100) {
    const batch = messageIds.slice(i, i + 100);

    const messages = await runTelegramOperation(userId, async (client) =>
      client.getMessages("me", { ids: batch }),
    );

    batch.forEach((id, index) => {
      const message = messages[index];

      if (
        !(message instanceof Api.Message) ||
        !(message.media instanceof Api.MessageMediaDocument)
      ) {
        missing.push(id);
      }
    });
  }

  return missing;
}

async function getOrRestoreTelegramClient(
  userId: string,
): Promise<TelegramClient> {
  let client = activeClients.get(userId);

  if (client) {
    try {
      if (await client.checkAuthorization()) {
        return client;
      }
    } catch {
      // Restore the client below.
    }

    activeClients.delete(userId);
    await client.disconnect().catch(() => {});
  }

  const savedSession = await getTelegramSession(userId);

  if (!savedSession) {
    throw new Error("Telegram account is not connected");
  }

  client = createTelegramClient(savedSession.sessionString);

  try {
    await client.connect();

    if (!(await client.checkAuthorization())) {
      await client.disconnect().catch(() => {});
      throw new Error("Telegram session has expired");
    }

    activeClients.set(userId, client);
    return client;
  } catch (error) {
    await client.disconnect().catch(() => {});
    throw error;
  }
}

async function findFileKeyMessage(client: TelegramClient) {
  const isFileKeyMessage = (message: Api.Message): boolean =>
    message.message.startsWith(FILE_KEY_PREFIX);

  const pinnedMessages = await client.getMessages("me", {
    filter: new Api.InputMessagesFilterPinned(),
    limit: 50,
  });

  const pinnedMatch = pinnedMessages.find(isFileKeyMessage);

  if (pinnedMatch) {
    return pinnedMatch;
  }

  const searchedMessages = await client.getMessages("me", {
    search: "vault-key",
    limit: 20,
  });

  return searchedMessages.find(isFileKeyMessage) ?? null;
}

// Retrieve the password-encrypted file-key record from Saved Messages.
export async function getTelegramFileKey(userId: string) {
  return withUserLock(userId, async () => {
    const client = await getOrRestoreTelegramClient(userId);
    const message = await findFileKeyMessage(client);

    if (!message) {
      return null;
    }

    return message.message;
  });
}

// Create or update the password-encrypted file-key record.
export async function saveTelegramFileKey(
  userId: string,
  encryptedRecord: string,
) {
  return withUserLock(userId, async () => {
    if (
      typeof encryptedRecord !== "string" ||
      !encryptedRecord.startsWith(FILE_KEY_PREFIX) ||
      encryptedRecord.length > 16_384
    ) {
      throw new Error("Invalid encrypted file-key record");
    }

    const client = await getOrRestoreTelegramClient(userId);
    const existingMessage = await findFileKeyMessage(client);

    if (existingMessage) {
      await client.editMessage("me", {
        message: existingMessage.id,
        text: encryptedRecord,
        parseMode: undefined,
      });

      await client
        .pinMessage("me", existingMessage.id, { notify: false })
        .catch(() => {});

      return { saved: true, updated: true };
    }

    const message = await client.sendMessage("me", {
      message: encryptedRecord,
      parseMode: undefined,
    });

    await client.pinMessage("me", message, { notify: false }).catch(() => {});

    return { saved: true, updated: false };
  });
}

export async function closeActiveTelegramClient(userId: string) {
  const client = activeClients.get(userId);

  if (client) {
    activeClients.delete(userId);
    await client.disconnect().catch(() => {});
  }
}

// Revoke Telegram authorization and remove the stored account.
export async function disconnectTelegramAccount(userId: string) {
  return withUserLock(userId, async () => {
    if (!userId) {
      throw new Error("User ID is required");
    }

    // Remove any unfinished login challenge.
    await discardLogin(userId);

    let client = activeClients.get(userId);
    let telegramRevoked = false;

    try {
      // Restore the saved client if the backend previously restarted.
      if (!client) {
        const savedSession = await getTelegramSession(userId);

        if (savedSession) {
          client = createTelegramClient(savedSession.sessionString);

          await client.connect();
        }
      }

      if (client) {
        const authorized = await client.checkAuthorization();

        if (authorized) {
          telegramRevoked = await client.logOut();
        }
      }
    } catch {
      // Local credential deletion must still proceed.
      telegramRevoked = false;
    } finally {
      activeClients.delete(userId);

      if (client) {
        await client.disconnect().catch(() => {});
      }
    }

    // Delete the account and encrypted session from PostgreSQL.
    await deleteTelegramAccount(userId);

    return {
      disconnected: true,
      telegramRevoked,
    };
  });
}

// Restore a Telegram client from its encrypted database session.
export async function reconnectTelegramClient(userId: string) {
  return withUserLock(userId, async () => {
    if (!userId) {
      throw new Error("User ID is required");
    }

    // Reuse an already connected client.
    const existingClient = activeClients.get(userId);

    if (existingClient) {
      try {
        const authorized = await existingClient.checkAuthorization();

        if (authorized) {
          return {
            connected: true,
            account: await getTelegramAccount(userId),
          };
        }
      } catch {
        // Existing client is no longer usable.
      }

      activeClients.delete(userId);
      await existingClient.disconnect().catch(() => {});
    }

    const savedSession = await getTelegramSession(userId);

    if (!savedSession) {
      return {
        connected: false,
        account: null,
      };
    }

    const client = createTelegramClient(savedSession.sessionString);

    try {
      await client.connect();

      const authorized = await client.checkAuthorization();

      if (!authorized) {
        await client.disconnect().catch(() => {});

        return {
          connected: false,
          account: savedSession.account,
        };
      }

      const telegramUser = await client.getMe();

      activeClients.set(userId, client);

      return {
        connected: true,
        account: {
          ...savedSession.account,
          username: telegramUser.username ?? null,
          firstName: telegramUser.firstName ?? null,
        },
      };
    } catch (error) {
      await client.disconnect().catch(() => {});
      throw error;
    }
  });
}

// Get account status, attempting reconnection when necessary.
export async function getTelegramAccountStatus(userId: string) {
  return reconnectTelegramClient(userId);
}

// Disconnect all Telegram clients during backend shutdown.
export async function shutdownTelegramClients() {
  clearInterval(cleanupTimer);

  const pendingClients = Array.from(pendingLogins.values()).map(
    (login) => login.client,
  );

  const connectedClients = Array.from(activeClients.values());

  pendingLogins.clear();
  activeClients.clear();

  const clients = new Set([...pendingClients, ...connectedClients]);

  await Promise.all(
    Array.from(clients).map((client) => client.disconnect().catch(() => {})),
  );
}

/**
 * Stream a Telegram document from Saved Messages.
 * Telegram operations remain serialized until the complete stream finishes.
 * Only encrypted file bytes are returned to the caller.
 */
/**
 * Download a Telegram-generated document thumbnail.
 * This is only for unencrypted files; encrypted thumbnails are embedded
 * in the first encrypted file chunk and must be decrypted in the browser.
 */
export async function downloadTelegramThumbnail(
  userId: string,
  messageId: number,
): Promise<Buffer | null> {
  return runTelegramOperation(userId, async (client) => {
    const messages = await client.getMessages("me", { ids: [messageId] });
    const message = messages[0];

    if (
      !(message instanceof Api.Message) ||
      !(message.media instanceof Api.MessageMediaDocument) ||
      !(message.media.document instanceof Api.Document)
    ) {
      throw new Error("Telegram document not found");
    }

    const sizes = (message.media.document.thumbs ?? []).filter(
      (thumb) =>
        thumb instanceof Api.PhotoSize || thumb instanceof Api.PhotoCachedSize,
    );

    if (!sizes.length) return null;

    const bytes = await client.downloadMedia(message, {
      thumb: sizes[sizes.length - 1],
    });

    return Buffer.isBuffer(bytes) ? bytes : null;
  });
}

export function streamTelegramFile(
  userId: string,
  messageId: number,
  signal?: AbortSignal,
): PassThrough {
  const output = new PassThrough();

  void runTelegramOperation(userId, async (client) => {
    if (signal?.aborted) {
      throw new Error("Download cancelled");
    }

    const messages = await client.getMessages("me", {
      ids: [messageId],
    });

    const message = messages[0];

    if (
      !(message instanceof Api.Message) ||
      !(message.media instanceof Api.MessageMediaDocument)
    ) {
      throw new Error("Telegram document not found");
    }

    const source = client.iterDownload(message.media, {
      requestSize: 512 * 1024,
      signal,
    });

    for await (const chunk of source) {
      if (signal?.aborted || output.destroyed) {
        throw new Error("Download cancelled");
      }

      if (!output.write(chunk)) {
        await once(output, "drain");
      }
    }
  })
    .then(() => {
      if (!output.destroyed) output.end();
    })
    .catch((error: unknown) => {
      output.destroy(
        error instanceof Error ? error : new Error("Telegram download failed"),
      );
    });

  return output;
}
