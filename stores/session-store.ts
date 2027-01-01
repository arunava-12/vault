"use client";

import { create } from "zustand";
import { db, type RememberedKey } from "@/lib/storage/db";
import { toast } from "sonner";
import {
  changeVaultPassword,
  checkPasswordStrength,
  createVault,
  openVault,
  resealVault,
  unlockVault,
  VaultError,
} from "@/lib/vault/vault";
import { importFileKey, setFileKey } from "@/lib/crypto/file-crypto";
import {
  loadOrCreateFileKey,
  rewrapFileKey,
} from "@/lib/telegram/file-key";
import { apiRequest } from "@/lib/api/client";
import type { VaultRecord, VaultSecret } from "@/types";

export type VaultState = "loading" | "none" | "locked" | "unlocked";

export type TgState =
  | "disconnected"
  | "connecting"
  | "connected"
  | "expired"
  | "error";

export interface TelegramAccount {
  id: string;
  firstName: string | null;
  lastName?: string | null;
  username: string | null;
  phone: string;
  premium?: boolean;
  connectedAt: string;
}

interface TelegramAccountResponse {
  connected: boolean;
  account: TelegramAccount | null;
}

interface TelegramDisconnectResponse {
  disconnected: boolean;
  telegramRevoked: boolean;
}

interface SessionStore {
  vault: VaultState;
  tg: TgState;
  tgError: string | null;
  account: TelegramAccount | null;
  key: CryptoKey | null;
  secret: VaultSecret | null;

  init(): Promise<void>;
  resetForAccountSwitch(): Promise<void>;
  unlock(password: string): Promise<void>;
  lock(): Promise<void>;
  reconnect(): Promise<void>;
  saveLogin(password?: string): Promise<void>;
  changePassword(oldPw: string, newPw: string): Promise<void>;
  forget(revoke: boolean): Promise<void>;
}

const VAULT_KEY = "telegram";
const REMEMBER_KEY = "remember";
const REMEMBER_MS = 7 * 24 * 60 * 60 * 1000;

const readVault = async (database = db) =>
  (await database.vault.get(VAULT_KEY))?.value as
    | VaultRecord
    | undefined;

const writeVault = (
  value: VaultRecord,
  database = db,
) => database.vault.put({ key: VAULT_KEY, value });

const remember = (
  key: CryptoKey,
  database = db,
) =>
  database.vault.put({
    key: REMEMBER_KEY,
    value: { key, expiresAt: Date.now() + REMEMBER_MS },
  });

const forgetKey = (database = db) =>
  database.vault.delete(REMEMBER_KEY);

let initOnce: Promise<void> | undefined;
let sessionGeneration = 0;

export const useSession = create<SessionStore>((set, get) => {
  async function connect(
    generation: number = sessionGeneration,
  ) {
    if (generation !== sessionGeneration) return;

    set({
      tg: "connecting",
      tgError: null,
    });

    try {
      const result = await apiRequest<TelegramAccountResponse>(
        "/telegram/account",
      );

      if (generation !== sessionGeneration) return;

      set({
        tg: result.connected ? "connected" : "disconnected",
        account: result.connected ? result.account : null,
        tgError: null,
      });

      return result;
    } catch (error) {
      if (generation !== sessionGeneration) return;

      const message =
        error instanceof Error
          ? error.message
          : "Unable to connect to Telegram.";

      set({
        tg: "error",
        tgError: message,
        account: null,
      });

      return undefined;
    }
  }

  async function applyFileKey(
    secret: VaultSecret | null,
    generation: number = sessionGeneration,
  ) {
    const fileKey = secret?.fileKey
      ? await importFileKey(secret.fileKey)
      : null;

    if (generation !== sessionGeneration) return;

    setFileKey(fileKey);
  }

  async function ensureFileKey(
    password: string,
    generation: number = sessionGeneration,
  ) {
    const database = db;
    const { secret: currentSecret, key } = get();

    if (
      !currentSecret ||
      currentSecret.fileKey ||
      !key ||
      get().tg !== "connected"
    ) {
      return;
    }

    try {
      const fileKey = await loadOrCreateFileKey(password);

      if (generation !== sessionGeneration) return;

      const secret = {
        ...currentSecret,
        fileKey,
      };

      const record = await readVault(database);

      if (generation !== sessionGeneration) return;

      if (record) {
        const updatedRecord = await resealVault(
          key,
          record,
          secret,
        );

        if (generation !== sessionGeneration) return;

        await writeVault(updatedRecord, database);
      }

      if (generation !== sessionGeneration) return;

      await applyFileKey(secret, generation);

      if (generation !== sessionGeneration) return;

      set({ secret });
    } catch (error) {
      if (generation !== sessionGeneration) return;

      toast.error(
        error instanceof VaultError &&
          error.code === "WRONG_PASSWORD"
          ? "Your files are encrypted with a different Vault password. Use that password to access your files."
          : `Couldn't set up file encryption: ${
              error instanceof Error
                ? error.message
                : "Unknown error"
            }`,
      );
    }
  }

  return {
    vault: "loading",
    tg: "disconnected",
    tgError: null,
    account: null,
    key: null,
    secret: null,

    async resetForAccountSwitch() {
      sessionGeneration++;
      initOnce = undefined;

      setFileKey(null);

      set({
        vault: "loading",
        tg: "disconnected",
        tgError: null,
        account: null,
        key: null,
        secret: null,
      });

      // Do not disconnect the backend Telegram session.
    },

    init() {
      const generation = sessionGeneration;
      const database = db;

      return (initOnce ??= (async () => {
        const record = await readVault(database);

        if (generation !== sessionGeneration) return;

        if (!record) {
          set({ vault: "none" });
          return;
        }

        const rememberedKey = (
          await database.vault.get(REMEMBER_KEY)
        )?.value as RememberedKey | undefined;

        if (generation !== sessionGeneration) return;

        if (
          rememberedKey &&
          rememberedKey.expiresAt > Date.now()
        ) {
          try {
            const secret = await openVault(
              rememberedKey.key,
              record,
            );

            if (generation !== sessionGeneration) return;

            if (!secret.fileKey) {
              throw new Error(
                "Vault password required to initialize file encryption.",
              );
            }

            await remember(rememberedKey.key, database);
            await applyFileKey(secret, generation);

            if (generation !== sessionGeneration) return;

            set({
              vault: "unlocked",
              key: rememberedKey.key,
              secret,
            });

            void connect(generation);

            return;
          } catch {
            if (generation !== sessionGeneration) return;
          }
        }

        if (rememberedKey) {
          await forgetKey(database);
        }

        if (generation === sessionGeneration) {
          set({ vault: "locked" });
        }
      })());
    },

    async unlock(password) {
      const generation = sessionGeneration;
      const database = db;
      const record = await readVault(database);

      if (generation !== sessionGeneration) return;

      if (!record) {
        set({ vault: "none" });
        return;
      }

      const { secret, key } = await unlockVault(
        password,
        record,
      );

      if (generation !== sessionGeneration) return;

      await remember(key, database);

      if (generation !== sessionGeneration) return;

      await applyFileKey(secret, generation);

      if (generation !== sessionGeneration) return;

      set({
        vault: "unlocked",
        key,
        secret,
      });

      const result = await connect(generation);

      if (
        generation === sessionGeneration &&
        result?.connected
      ) {
        await ensureFileKey(password, generation);
      }
    },

    async lock() {
      const generation = ++sessionGeneration;
      const database = db;
      initOnce = undefined;

      await forgetKey(database);

      if (generation !== sessionGeneration) return;

      setFileKey(null);

      const record = await readVault(database);

      if (generation !== sessionGeneration) return;

      set({
        vault: record ? "locked" : "none",
        key: null,
        secret: null,
        // Telegram remains connected on the backend.
      });
    },

    async reconnect() {
      const generation = sessionGeneration;

      await connect(generation);
    },

    async saveLogin(password) {
      const generation = sessionGeneration;
      const database = db;

      // The backend must already have completed Telegram authentication.
      const result = await connect(generation);

      if (generation !== sessionGeneration) return;

      if (!result?.connected || !result.account) {
        throw new Error(
          "Telegram authentication was not completed. Please try again.",
        );
      }

      const existing = await readVault(database);

      if (generation !== sessionGeneration) return;

      const current = get();
      let secret: VaultSecret = {
        fileKey: current.secret?.fileKey,
      };

      if (existing && current.key && !password) {
        if (!secret.fileKey) {
          throw new Error(
            "Enter your Vault password to initialize file encryption.",
          );
        }

        const updatedRecord = await resealVault(
          current.key,
          existing,
          secret,
        );

        if (generation !== sessionGeneration) return;

        await writeVault(updatedRecord, database);
      } else {
        if (!password) {
          throw new Error(
            "Create or enter a Vault password to protect your encryption key.",
          );
        }

        checkPasswordStrength(password);

        try {
          const fileKey = await loadOrCreateFileKey(password);

          if (generation !== sessionGeneration) return;

          secret = {
            fileKey,
          };
        } catch (error) {
          if (generation !== sessionGeneration) return;

          if (
            error instanceof VaultError &&
            error.code === "WRONG_PASSWORD"
          ) {
            throw new Error(
              "This Telegram account already has encrypted Vault files. Enter the Vault password you used previously.",
            );
          }

          throw error;
        }

        const vault = await createVault(password, secret);

        if (generation !== sessionGeneration) return;

        await writeVault(vault.record, database);

        if (generation !== sessionGeneration) return;

        await remember(vault.key, database);

        if (generation !== sessionGeneration) return;

        set({ key: vault.key });
      }

      if (generation !== sessionGeneration) return;

      await applyFileKey(secret, generation);

      if (generation !== sessionGeneration) return;

      set({
        vault: "unlocked",
        secret,
        key: get().key,
        tg: "connected",
        account: result.account,
        tgError: null,
      });
    },

    async changePassword(oldPw, newPw) {
      const generation = sessionGeneration;
      const database = db;

      const record = await readVault(database);

      if (generation !== sessionGeneration) return;

      if (!record) {
        throw new Error("No stored Vault credentials.");
      }

      const fileKey = get().secret?.fileKey;

      if (fileKey && get().tg !== "connected") {
        throw new Error(
          "Connect Telegram first so the encryption key in Saved Messages can be updated.",
        );
      }

      const vault = await changeVaultPassword(
        oldPw,
        newPw,
        record,
      );

      if (generation !== sessionGeneration) return;

      // Update Telegram's encrypted key before replacing the local vault.
      if (fileKey) {
        await rewrapFileKey(newPw, fileKey);

        if (generation !== sessionGeneration) return;
      }

      await writeVault(vault.record, database);

      if (generation !== sessionGeneration) return;

      await remember(vault.key, database);

      if (generation !== sessionGeneration) return;

      set({
        key: vault.key,
      });
    },

    async forget(revoke) {
      const generation = ++sessionGeneration;
      const database = db;
      initOnce = undefined;

      if (revoke) {
        const result = await apiRequest<TelegramDisconnectResponse>(
          "/telegram/disconnect",
          {
            method: "POST",
          },
        );

        if (generation !== sessionGeneration) return;

        if (!result.disconnected) {
          throw new Error("Unable to disconnect Telegram.");
        }
      }

      if (generation !== sessionGeneration) return;

      await database.vault.bulkDelete([
        VAULT_KEY,
        REMEMBER_KEY,
      ]);

      if (generation !== sessionGeneration) return;

      setFileKey(null);

      set({
        vault: "none",
        key: null,
        secret: null,
        tg: revoke ? "disconnected" : get().tg,
        account: revoke ? null : get().account,
        tgError: null,
      });
    },
  };
});
