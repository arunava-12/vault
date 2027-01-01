import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  vaultGet: vi.fn(),
  vaultPut: vi.fn(),
  vaultDelete: vi.fn(),
  vaultBulkDelete: vi.fn(),
  setFileKey: vi.fn(),
  importFileKey: vi.fn(),
  unlockVault: vi.fn(),
  openVault: vi.fn(),
  createVault: vi.fn(),
  resealVault: vi.fn(),
  changeVaultPassword: vi.fn(),
  checkPasswordStrength: vi.fn(),
  loadOrCreateFileKey: vi.fn(),
  rewrapFileKey: vi.fn(),
  apiRequest: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("@/lib/storage/db", () => ({
  db: {
    vault: {
      get: mocks.vaultGet,
      put: mocks.vaultPut,
      delete: mocks.vaultDelete,
      bulkDelete: mocks.vaultBulkDelete,
    },
  },
}));

vi.mock("@/lib/crypto/file-crypto", () => ({
  importFileKey: mocks.importFileKey,
  setFileKey: mocks.setFileKey,
}));

vi.mock("@/lib/vault/vault", () => ({
  changeVaultPassword: mocks.changeVaultPassword,
  checkPasswordStrength: mocks.checkPasswordStrength,
  createVault: mocks.createVault,
  openVault: mocks.openVault,
  resealVault: mocks.resealVault,
  unlockVault: mocks.unlockVault,
  VaultError: class VaultError extends Error {
    code: string;

    constructor(message: string, code: string) {
      super(message);
      this.code = code;
    }
  },
}));

vi.mock("@/lib/telegram/file-key", () => ({
  loadOrCreateFileKey: mocks.loadOrCreateFileKey,
  rewrapFileKey: mocks.rewrapFileKey,
}));

vi.mock("@/lib/api/client", () => ({
  apiRequest: mocks.apiRequest,
}));

vi.mock("sonner", () => ({
  toast: {
    error: mocks.toastError,
  },
}));

import { useSession } from "./session-store";

describe("Session account isolation", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.vaultGet.mockResolvedValue({
      key: "telegram",
      value: { encrypted: true },
    });

    mocks.vaultPut.mockResolvedValue(undefined);
    mocks.vaultDelete.mockResolvedValue(undefined);
    mocks.vaultBulkDelete.mockResolvedValue(undefined);
  });

  it("ignores an unlock that completes after an account switch", async () => {
    let resolveUnlock!: (value: {
      secret: { fileKey?: string };
      key: CryptoKey;
    }) => void;

    mocks.unlockVault.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveUnlock = resolve;
        }),
    );

    const unlockPromise = useSession.getState().unlock("test-password");

    // Wait until unlockVault has started and is waiting for completion.
    await vi.waitFor(() => {
      expect(mocks.unlockVault).toHaveBeenCalledOnce();
    });

    // Invalidate the old account's pending session operations.
    await useSession.getState().resetForAccountSwitch();

    const staleKey = {} as CryptoKey;

    resolveUnlock({
      secret: { fileKey: "old-account-file-key" },
      key: staleKey,
    });

    await unlockPromise;

    // The stale operation must not remember or install the old key.
    expect(mocks.vaultPut).not.toHaveBeenCalled();
    expect(mocks.importFileKey).not.toHaveBeenCalled();
    expect(mocks.setFileKey).toHaveBeenCalledWith(null);
    expect(mocks.setFileKey).not.toHaveBeenCalledWith(staleKey);

    expect(useSession.getState()).toMatchObject({
      vault: "loading",
      key: null,
      secret: null,
    });
  });

  it("ignores Vault initialization that completes after an account switch", async () => {
    let resolveOpenVault!: (value: { fileKey: string }) => void;

    const rememberedKey = {} as CryptoKey;

    mocks.vaultGet
      .mockResolvedValueOnce({
        key: "telegram",
        value: { encrypted: true },
      })
      .mockResolvedValueOnce({
        key: "remember",
        value: {
          key: rememberedKey,
          expiresAt: Date.now() + 60_000,
        },
      });

    mocks.openVault.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveOpenVault = resolve;
        }),
    );

    const initPromise = useSession.getState().init();

    await vi.waitFor(() => {
      expect(mocks.openVault).toHaveBeenCalledOnce();
    });

    await useSession.getState().resetForAccountSwitch();

    resolveOpenVault({
      fileKey: "old-account-file-key",
    });

    await initPromise;

    expect(mocks.vaultPut).not.toHaveBeenCalled();
    expect(mocks.importFileKey).not.toHaveBeenCalled();
    expect(mocks.setFileKey).toHaveBeenCalledWith(null);

    expect(useSession.getState()).toMatchObject({
      vault: "loading",
      key: null,
      secret: null,
    });
  });

  it("ignores password changes that complete after an account switch", async () => {
    let resolvePasswordChange!: (value: never) => void;

    mocks.changeVaultPassword.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvePasswordChange = resolve;
        }),
    );

    const changePromise = useSession
      .getState()
      .changePassword("old-password", "new-password");

    await vi.waitFor(() => {
      expect(mocks.changeVaultPassword).toHaveBeenCalledOnce();
    });

    await useSession.getState().resetForAccountSwitch();

    resolvePasswordChange({
      record: {},
      key: {} as CryptoKey,
    } as never);

    await changePromise;

    expect(mocks.rewrapFileKey).not.toHaveBeenCalled();
    expect(mocks.vaultPut).not.toHaveBeenCalled();
    expect(mocks.setFileKey).toHaveBeenCalledWith(null);
  });

  it("ignores login creation that completes after an account switch", async () => {
    let resolveCreateVault!: (value: { record: never; key: CryptoKey }) => void;

    mocks.apiRequest.mockResolvedValue({
      connected: true,
      account: { id: "old-account" },
    });

    mocks.loadOrCreateFileKey.mockResolvedValue("old-file-key");

    mocks.createVault.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveCreateVault = resolve;
        }),
    );

    const loginPromise = useSession.getState().saveLogin("test-password");

    await vi.waitFor(() => {
      expect(mocks.createVault).toHaveBeenCalledOnce();
    });

    await useSession.getState().resetForAccountSwitch();

    resolveCreateVault({
      record: {} as never,
      key: {} as CryptoKey,
    });

    await loginPromise;

    expect(mocks.vaultPut).not.toHaveBeenCalled();
    expect(mocks.setFileKey).toHaveBeenCalledWith(null);

    expect(useSession.getState()).toMatchObject({
      vault: "loading",
      key: null,
      secret: null,
    });
  });
});
