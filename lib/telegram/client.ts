import type { TelegramClient } from "telegram";
import { getTelegram } from "./loader";
import { TgError, toTgError } from "./errors";

/**
 * Thin service around one GramJS client.
 *
 * The browser talks MTProto over WSS directly to Telegram's endpoints.
 * The session string only leaves this module via exportSession().
 */

export interface TgAccount {
  id: string;
  firstName: string;
  lastName?: string;
  username?: string;
  phone?: string;
  premium: boolean;
}

export interface ApiCreds {
  apiId: number;
  apiHash: string;
}

let client: TelegramClient | null = null;
let creds: ApiCreds | null = null;
let account: TgAccount | null = null;

// Invalidates connection attempts that belong to an older lifecycle.
let lifecycleGeneration = 0;

export const getClient = (): TelegramClient => {
  if (!client) {
    throw new TgError("SESSION_EXPIRED", "Telegram is not connected.");
  }

  return client;
};

export const getAccount = () => account;
export const getCreds = () => creds;

function isCurrent(cl: TelegramClient, generation: number): boolean {
  return client === cl && lifecycleGeneration === generation;
}

async function destroyClient(cl: TelegramClient): Promise<void> {
  await cl.destroy().catch(() => {});
}

async function makeClient(session: string, c: ApiCreds) {
  const tg = await getTelegram();

  const cl = new tg.TelegramClient(
    new tg.StringSession(session),
    c.apiId,
    c.apiHash,
    {
      connectionRetries: 5,
      retryDelay: 1500,
      autoReconnect: true,
      useWSS: true,
      floodSleepThreshold: 60,
      deviceModel: "vault (web)",
      systemVersion:
        typeof navigator !== "undefined"
          ? navigator.platform || "Browser"
          : "Browser",
      appVersion: "1.0",
    },
  );

  cl.setLogLevel("error" as never);

  return cl;
}

function toAccount(u: {
  id: { toString(): string };
  firstName?: string;
  lastName?: string;
  username?: string;
  phone?: string;
  premium?: boolean;
}): TgAccount {
  return {
    id: u.id.toString(),
    firstName: u.firstName ?? "",
    lastName: u.lastName,
    username: u.username,
    phone: u.phone,
    premium: !!u.premium,
  };
}

async function loadMe(
  cl: TelegramClient,
  generation: number,
): Promise<TgAccount> {
  const me = await cl.getMe();

  if (!isCurrent(cl, generation)) {
    throw new TgError(
      "SESSION_EXPIRED",
      "Telegram connection was superseded.",
    );
  }

  const currentAccount = toAccount(me as never);
  account = currentAccount;

  return currentAccount;
}

/* ---------------- login flow ---------------- */

export async function beginLogin(c: ApiCreds): Promise<void> {
  await disconnect();

  const generation = lifecycleGeneration;

  if (
    !Number.isInteger(c.apiId) ||
    c.apiId <= 0 ||
    !/^[0-9a-f]{32}$/i.test(c.apiHash)
  ) {
    throw new TgError(
      "API_ID_INVALID",
      "API ID must be a number and API hash a 32-character hex string.",
    );
  }

  const cl = await makeClient("", c);

  if (generation !== lifecycleGeneration) {
    await destroyClient(cl);
    return;
  }

  client = cl;
  creds = c;

  try {
    await cl.connect();

    if (!isCurrent(cl, generation)) {
      await destroyClient(cl);
      return;
    }
  } catch (e) {
    if (isCurrent(cl, generation)) {
      client = null;
      creds = null;
      account = null;
    }

    await destroyClient(cl);
    throw toTgError(e);
  }
}

export async function sendCode(
  phone: string,
): Promise<{ phoneCodeHash: string; viaApp: boolean }> {
  const cl = getClient();
  const c = creds;
  const generation = lifecycleGeneration;

  if (!c) {
    throw new TgError("SESSION_EXPIRED", "Telegram login is not initialized.");
  }

  try {
    const r = await cl.sendCode(
      { apiId: c.apiId, apiHash: c.apiHash },
      phone.replace(/[\s()-]/g, ""),
    );

    if (!isCurrent(cl, generation)) {
      throw new TgError(
        "SESSION_EXPIRED",
        "Telegram connection was superseded.",
      );
    }

    return {
      phoneCodeHash: r.phoneCodeHash,
      viaApp: r.isCodeViaApp,
    };
  } catch (e) {
    throw toTgError(e);
  }
}

/** Returns PASSWORD_NEEDED when the account has two-step verification. */
export async function signInWithCode(
  phone: string,
  phoneCodeHash: string,
  code: string,
): Promise<TgAccount | "PASSWORD_NEEDED"> {
  const cl = getClient();
  const generation = lifecycleGeneration;
  const { Api } = await getTelegram();

  if (!isCurrent(cl, generation)) {
    throw new TgError(
      "SESSION_EXPIRED",
      "Telegram connection was superseded.",
    );
  }

  try {
    const r = await cl.invoke(
      new Api.auth.SignIn({
        phoneNumber: phone.replace(/[\s()-]/g, ""),
        phoneCodeHash,
        phoneCode: code.trim(),
      }),
    );

    if (!isCurrent(cl, generation)) {
      throw new TgError(
        "SESSION_EXPIRED",
        "Telegram connection was superseded.",
      );
    }

    if (r instanceof Api.auth.AuthorizationSignUpRequired) {
      throw new TgError(
        "SIGN_UP_REQUIRED",
        "No Telegram account for this number. Create one in the Telegram app first.",
      );
    }

    return await loadMe(cl, generation);
  } catch (e) {
    const err = toTgError(e);

    if (err.code === "PASSWORD_NEEDED") {
      return "PASSWORD_NEEDED";
    }

    throw err;
  }
}

/** Two-step verification (SRP). The password is used once and never stored. */
export async function signInWithPassword(
  password: string,
): Promise<TgAccount> {
  const cl = getClient();
  const generation = lifecycleGeneration;
  const { Api } = await getTelegram();
  const { computeCheck } = await import("telegram/Password");

  if (!isCurrent(cl, generation)) {
    throw new TgError(
      "SESSION_EXPIRED",
      "Telegram connection was superseded.",
    );
  }

  try {
    const pw = await cl.invoke(new Api.account.GetPassword());

    if (!isCurrent(cl, generation)) {
      throw new TgError(
        "SESSION_EXPIRED",
        "Telegram connection was superseded.",
      );
    }

    await cl.invoke(
      new Api.auth.CheckPassword({
        password: await computeCheck(pw, password),
      }),
    );

    if (!isCurrent(cl, generation)) {
      throw new TgError(
        "SESSION_EXPIRED",
        "Telegram connection was superseded.",
      );
    }

    return await loadMe(cl, generation);
  } catch (e) {
    throw toTgError(e);
  }
}

/* ---------------- session lifecycle ---------------- */

/** Reconnect with a stored session and verify it is still authorized. */
export async function resumeSession(
  session: string,
  c: ApiCreds,
): Promise<TgAccount> {
  await disconnect();

  const generation = lifecycleGeneration;
  const cl = await makeClient(session, c);

  if (generation !== lifecycleGeneration) {
    await destroyClient(cl);
    throw new TgError(
      "SESSION_EXPIRED",
      "Telegram connection was superseded.",
    );
  }

  client = cl;
  creds = c;

  try {
    await cl.connect();

    if (!isCurrent(cl, generation)) {
      await destroyClient(cl);
      throw new TgError(
        "SESSION_EXPIRED",
        "Telegram connection was superseded.",
      );
    }

    const authorized = await cl.checkAuthorization();

    if (!isCurrent(cl, generation)) {
      await destroyClient(cl);
      throw new TgError(
        "SESSION_EXPIRED",
        "Telegram connection was superseded.",
      );
    }

    if (!authorized) {
      throw new TgError(
        "SESSION_EXPIRED",
        "Your Telegram session was revoked or expired. Sign in again.",
      );
    }

    return await loadMe(cl, generation);
  } catch (e) {
    if (isCurrent(cl, generation)) {
      client = null;
      creds = null;
      account = null;
    }

    await destroyClient(cl);
    throw toTgError(e);
  }
}

export function exportSession(): string {
  return getClient().session.save() as unknown as string;
}

/**
 * Disconnect the current client and invalidate any pending lifecycle work.
 */
export async function disconnect(): Promise<void> {
  lifecycleGeneration++;

  const currentClient = client;

  client = null;
  creds = null;
  account = null;

  if (currentClient) {
    await destroyClient(currentClient);
  }
}

/** Revoke this session on Telegram's side, then drop the client. */
export async function logOut(): Promise<void> {
  const currentClient = client;
  const generation = lifecycleGeneration;

  if (currentClient) {
    const { Api } = await getTelegram();

    if (isCurrent(currentClient, generation)) {
      await currentClient
        .invoke(new Api.auth.LogOut())
        .catch(() => {});
    }
  }

  // Only disconnect if the client we logged out is still the active one.
  if (
    currentClient &&
    isCurrent(currentClient, generation)
  ) {
    await disconnect();
  }
}

export const isConnected = () => !!client?.connected;