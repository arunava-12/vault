"use client";

import { create } from "zustand";
import { apiRequest, ApiError } from "@/lib/api/client";
import { switchUserDatabase } from "@/lib/storage/db";
import { useSession } from "@/stores/session-store";
import { useUi } from "@/stores/ui-store";
import { useTransfers } from "@/stores/transfer-store";

export interface AuthUser {
  id: string;
  email: string;
  name: string | null;
  createdAt: string;
}

interface AuthStore {
  user: AuthUser | null;
  loading: boolean;
  initialized: boolean;

  init(): Promise<void>;
  login(email: string, password: string): Promise<void>;
  register(email: string, password: string, name?: string): Promise<void>;
  logout(): Promise<void>;
}

interface AuthResponse {
  user: AuthUser;
}

// Invalidates asynchronous authentication operations from older sessions.
let authGeneration = 0;

// Serialize database switches so an older switch cannot finish after a newer one.
let databaseSwitchQueue: Promise<void> = Promise.resolve();

let setAuthUser: (user: AuthUser | null) => void = () => {};

function switchDatabaseForGeneration(
  userId: string | null,
  generation: number,
): Promise<boolean> {
  const operation = databaseSwitchQueue.then(async () => {
    if (generation !== authGeneration) return false;

    await switchUserDatabase(userId);

    return generation === authGeneration;
  });

  databaseSwitchQueue = operation.then(
    () => undefined,
    () => undefined,
  );

  return operation;
}

async function recoverFailedAccountSwitch(
  generation: number,
): Promise<void> {
  if (generation !== authGeneration) return;

  useTransfers.getState().cancelAll();

  try {
    await useSession.getState().resetForAccountSwitch();
    useUi.getState().resetForAccountSwitch();

    await switchDatabaseForGeneration(null, generation);
  } catch (recoveryError) {
    console.error(
      "Unable to fully recover from account switch failure:",
      recoveryError,
    );
  }

  if (generation !== authGeneration) return;

  try {
    await apiRequest<{ message: string }>("/auth/logout", {
      method: "POST",
    });
  } catch (logoutError) {
    console.error(
      "Unable to invalidate the backend session after account switch failure:",
      logoutError,
    );
  }

  if (generation === authGeneration) {
    setAuthUser(null);
  }
}

export const useAuth = create<AuthStore>((set, get) => {
  setAuthUser = (user) => set({ user });

  return {
    user: null,
    loading: true,
    initialized: false,

    async init() {
      if (get().initialized) return;

      const generation = authGeneration;

      try {
        const response = await apiRequest<AuthResponse>("/auth/me");

        if (generation !== authGeneration) return;

        const switched = await switchDatabaseForGeneration(
          response.user.id,
          generation,
        );

        if (!switched || generation !== authGeneration) return;

        set({ user: response.user });
      } catch (error) {
        if (generation !== authGeneration) return;

        if (!(error instanceof ApiError && error.status === 401)) {
          console.error("Unable to restore Vault session:", error);
        }

        const switched = await switchDatabaseForGeneration(null, generation);

        if (!switched || generation !== authGeneration) return;

        set({ user: null });
      } finally {
        if (generation === authGeneration) {
          set({ loading: false, initialized: true });
        }
      }
    },

    async login(email, password) {
      const generation = ++authGeneration;
      set({ loading: false, initialized: true });

      useTransfers.getState().cancelAll();

      const response = await apiRequest<AuthResponse>("/auth/login", {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });

      if (generation !== authGeneration) return;

      try {
        await useSession.getState().resetForAccountSwitch();
        useUi.getState().resetForAccountSwitch();

        const switched = await switchDatabaseForGeneration(
          response.user.id,
          generation,
        );

        if (!switched || generation !== authGeneration) return;

        set({ user: response.user });
      } catch (error) {
        await recoverFailedAccountSwitch(generation);
        throw error;
      }
    },

    async register(email, password, name) {
      const generation = ++authGeneration;
      set({ loading: false, initialized: true });

      useTransfers.getState().cancelAll();

      const response = await apiRequest<AuthResponse>("/auth/register", {
        method: "POST",
        body: JSON.stringify({ email, password, name }),
      });

      if (generation !== authGeneration) return;

      try {
        await useSession.getState().resetForAccountSwitch();
        useUi.getState().resetForAccountSwitch();

        const switched = await switchDatabaseForGeneration(
          response.user.id,
          generation,
        );

        if (!switched || generation !== authGeneration) return;

        set({ user: response.user });
      } catch (error) {
        await recoverFailedAccountSwitch(generation);
        throw error;
      }
    },

    async logout() {
      const generation = ++authGeneration;
      set({ loading: false, initialized: true });

      useTransfers.getState().cancelAll();

      let logoutError: unknown;

      try {
        await apiRequest<{ message: string }>("/auth/logout", {
          method: "POST",
        });
      } catch (error) {
        logoutError = error;
      }

      if (generation !== authGeneration) return;

      await useSession.getState().resetForAccountSwitch();
      useUi.getState().resetForAccountSwitch();

      const switched = await switchDatabaseForGeneration(null, generation);

      if (!switched || generation !== authGeneration) return;

      set({ user: null });

      if (logoutError) throw logoutError;
    },
  };
});
