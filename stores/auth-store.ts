"use client";

import { create } from "zustand";
import { apiRequest, ApiError } from "@/lib/api/client";
import { switchUserDatabase } from "@/lib/storage/db";
import { useSession } from "@/stores/session-store";
import { useUi } from "@/stores/ui-store";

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

export const useAuth = create<AuthStore>((set) => ({
  user: null,
  loading: true,
  initialized: false,

  async init() {
    try {
      const response = await apiRequest<AuthResponse>("/auth/me");

      await switchUserDatabase(response.user.id);

      set({ user: response.user });
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        await switchUserDatabase(null);
        set({ user: null });
      } else {
        console.error("Unable to restore Vault session:", error);
        await switchUserDatabase(null);
        set({ user: null });
      }
    } finally {
      set({ loading: false, initialized: true });
    }
  },

  async login(email, password) {
    const response = await apiRequest<AuthResponse>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });

    await useSession.getState().resetForAccountSwitch();
    useUi.getState().resetForAccountSwitch();

    await switchUserDatabase(response.user.id);

    set({ user: response.user });
  },

  async register(email, password, name) {
    const response = await apiRequest<AuthResponse>("/auth/register", {
      method: "POST",
      body: JSON.stringify({ email, password, name }),
    });

    await useSession.getState().resetForAccountSwitch();
    useUi.getState().resetForAccountSwitch();

    await switchUserDatabase(response.user.id);

    set({ user: response.user });
  },

  async logout() {
    await apiRequest<{ message: string }>("/auth/logout", {
      method: "POST",
    });

    await useSession.getState().resetForAccountSwitch();
    useUi.getState().resetForAccountSwitch();

    await switchUserDatabase(null);

    set({ user: null });
  },
}));