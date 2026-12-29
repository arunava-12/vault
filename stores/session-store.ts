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
import { loadOrCreateFileKey, rewrapFileKey } from "@/lib/telegram/file-key";
import * as tg from "@/lib/telegram/client";
import { toTgError } from "@/lib/telegram/errors";
import type { VaultRecord, VaultSecret } from "@/types";

/**
 * Vault + Telegram connection lifecycle.
 * vault: loading → none | locked ⇄ unlocked
 * tg: disconnected → connecting → connected | expired | error
 */
export type VaultState = "loading" | "none" | "locked" | "unlocked";
export type TgState =
  | "disconnected"
  | "connecting"
  | "connected"
  | "expired"
  | "error";

interface SessionStore {
  vault: VaultState;
  tg: TgState;
  tgError: string | null;
  account: tg.TgAccount | null;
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

const readVault = async () =>
  (await db.vault.get(VAULT_KEY))?.value as VaultRecord | undefined;

const writeVault = (value: VaultRecord) =>
  db.vault.put({ key: VAULT_KEY, value });

const remember = (key: CryptoKey) =>
  db.vault.put({
    key: REMEMBER_KEY,
    value: { key, expiresAt: Date.now() + REMEMBER_MS },
  });

const forgetKey = () => db.vault.delete(REMEMBER_KEY);

let initOnce: Promise<void> | undefined;

// Every account/session transition invalidates earlier asynchronous work.
let sessionGeneration = 0;

export const useSession = create<SessionStore>((set, get) => {
  async function connect(
    secret: VaultSecret,
    generation: number = sessionGeneration,
  ) {
    if (generation !== sessionGeneration) return;

    set({ tg: "connecting", tgError: null });

    try {
      const account = await tg.resumeSession(secret.session, {
        apiId: secret.apiId,
        apiHash: secret.apiHash,
      });

      if (generation !== sessionGeneration) return;

      set({ tg: "connected", account });
    } catch (e) {
      if (generation !== sessionGeneration) return;

      const err = toTgError(e);

      set({
        tg: err.code === "SESSION_EXPIRED" ? "expired" : "error",
        tgError: err.message,
        account: null,
      });
    }
  }

  async function applyFileKey(secret: VaultSecret | null) {
    const fileKey = secret?.fileKey
      ? await importFileKey(secret.fileKey)
      : null;

    setFileKey(fileKey);
  }

  async function ensureFileKey(
    password: string,
    generation: number = sessionGeneration,
  ) {
    const { secret: s, key } = get();

    if (!s || s.fileKey || !key || get().tg !== "connected") return;

    try {
      const fileKey = await loadOrCreateFileKey(password);

      if (generation !== sessionGeneration) return;

      const secret = { ...s, fileKey };
      const rec = await readVault();

      if (generation !== sessionGeneration) return;

      if (rec) {
        const updatedRecord = await resealVault(key, rec, secret);

        if (generation !== sessionGeneration) return;

        await writeVault(updatedRecord);
      }

      if (generation !== sessionGeneration) return;

      set({ secret });
      await applyFileKey(secret);
    } catch (e) {
      if (generation !== sessionGeneration) return;

      toast.error(
        e instanceof VaultError && e.code === "WRONG_PASSWORD"
          ? "Your files are encrypted with the vault password from another device. Change this device's password to that one to upload and open files."
          : `Couldn't set up file encryption: ${toTgError(e).message}`,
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
      // Invalidate all outstanding operations immediately.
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

      await tg.disconnect();
    },

    init() {
      const generation = sessionGeneration;

      return (initOnce ??= (async () => {
        const record = await readVault();

        if (generation !== sessionGeneration) return;

        if (!record) {
          set({ vault: "none" });
          return;
        }

        const rem = (await db.vault.get(REMEMBER_KEY))
          ?.value as RememberedKey | undefined;

        if (generation !== sessionGeneration) return;

        if (rem && rem.expiresAt > Date.now()) {
          try {
            const secret = await openVault(rem.key, record);

            if (generation !== sessionGeneration) return;

            if (!secret.fileKey) {
              throw new Error(
                "password needed once to set up file encryption",
              );
            }

            await remember(rem.key);
            await applyFileKey(secret);

            if (generation !== sessionGeneration) return;

            set({
              vault: "unlocked",
              key: rem.key,
              secret,
            });

            void connect(secret, generation);
            return;
          } catch {
            if (generation !== sessionGeneration) return;

            // Fall through to password prompt if the remembered key is invalid.
          }
        }

        if (generation !== sessionGeneration) return;

        if (rem) await forgetKey();

        if (generation === sessionGeneration) {
          set({ vault: "locked" });
        }
      })());
    },

    async unlock(password) {
      const generation = sessionGeneration;
      const record = await readVault();

      if (generation !== sessionGeneration) return;

      if (!record) {
        set({ vault: "none" });
        return;
      }

      const { secret, key } = await unlockVault(password, record);

      if (generation !== sessionGeneration) return;

      await remember(key);
      await applyFileKey(secret);

      if (generation !== sessionGeneration) return;

      set({ vault: "unlocked", key, secret });

      void connect(secret, generation).then(() =>
        ensureFileKey(password, generation),
      );
    },

    async lock() {
      // Invalidate any pending connect or initialization.
      sessionGeneration++;
      initOnce = undefined;

      await forgetKey();
      setFileKey(null);
      await tg.disconnect();

      const record = await readVault();

      set({
        vault: record ? "locked" : "none",
        key: null,
        secret: null,
        tg: "disconnected",
        account: null,
        tgError: null,
      });
    },

    async reconnect() {
      const s = get().secret;
      const generation = sessionGeneration;

      if (s) await connect(s, generation);
    },

    async saveLogin(password) {
      const generation = sessionGeneration;
      const creds = tg.getCreds();

      if (!creds) {
        throw new Error("No Telegram login in progress.");
      }

      let secret: VaultSecret = {
        session: tg.exportSession(),
        apiId: creds.apiId,
        apiHash: creds.apiHash,
        fileKey: get().secret?.fileKey,
      };

      const existing = await readVault();

      if (generation !== sessionGeneration) return;

      const { key } = get();

      if (existing && key && !password) {
        const updatedRecord = await resealVault(key, existing, secret);

        if (generation !== sessionGeneration) return;

        await writeVault(updatedRecord);
      } else {
        if (!password) {
          throw new Error("Create a vault password to protect your session.");
        }

        checkPasswordStrength(password);

        try {
          const fileKey = await loadOrCreateFileKey(password);

          if (generation !== sessionGeneration) return;

          secret = { ...secret, fileKey };
        } catch (e) {
          if (generation !== sessionGeneration) return;

          if (e instanceof VaultError && e.code === "WRONG_PASSWORD") {
            throw new Error(
              "This Telegram account already has encrypted vault files. Enter the vault password you used before.",
            );
          }

          throw e;
        }

        const v = await createVault(password, secret);

        if (generation !== sessionGeneration) return;

        await writeVault(v.record);
        await remember(v.key);

        set({ key: v.key });
      }

      if (generation !== sessionGeneration) return;

      set({ secret });

      await applyFileKey(secret);

      if (generation !== sessionGeneration) return;

      set({
        vault: "unlocked",
        tg: "connected",
        tgError: null,
        account: tg.getAccount(),
      });
    },

    async changePassword(oldPw, newPw) {
      const generation = sessionGeneration;
      const record = await readVault();

      if (generation !== sessionGeneration) return;

      if (!record) {
        throw new Error("No stored credentials.");
      }

      const fileKey = get().secret?.fileKey;

      if (fileKey && get().tg !== "connected") {
        throw new Error(
          "Connect Telegram first: the encryption key in your Saved Messages has to be re-locked with the new password.",
        );
      }

      const v = await changeVaultPassword(oldPw, newPw, record);

      if (generation !== sessionGeneration) return;

      if (fileKey) {
        await rewrapFileKey(newPw, fileKey);

        if (generation !== sessionGeneration) return;
      }

      await writeVault(v.record);
      await remember(v.key);

      if (generation !== sessionGeneration) return;

      set({ key: v.key });
    },

    async forget(revoke) {
      const generation = sessionGeneration;

      if (revoke) {
        await tg.logOut();
      } else {
        await tg.disconnect();
      }

      if (generation !== sessionGeneration) return;

      await db.vault.bulkDelete([VAULT_KEY, REMEMBER_KEY]);

      if (generation !== sessionGeneration) return;

      setFileKey(null);

      set({
        vault: "none",
        key: null,
        secret: null,
        tg: "disconnected",
        account: null,
        tgError: null,
      });
    },
  };
});