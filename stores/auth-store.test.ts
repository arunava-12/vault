import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  apiRequest: vi.fn(),
  switchUserDatabase: vi.fn(),
  resetSession: vi.fn(),
  resetUi: vi.fn(),
  cancelAll: vi.fn(),
}));

vi.mock("@/lib/api/client", () => ({
  apiRequest: mocks.apiRequest,
  ApiError: class ApiError extends Error {
    status: number;

    constructor(message: string, status: number) {
      super(message);
      this.status = status;
    }
  },
}));

vi.mock("@/lib/storage/db", () => ({
  switchUserDatabase: mocks.switchUserDatabase,
}));

vi.mock("@/stores/session-store", () => ({
  useSession: {
    getState: () => ({
      resetForAccountSwitch: mocks.resetSession,
    }),
  },
}));

vi.mock("@/stores/ui-store", () => ({
  useUi: {
    getState: () => ({
      resetForAccountSwitch: mocks.resetUi,
    }),
  },
}));

vi.mock("@/stores/transfer-store", () => ({
  useTransfers: {
    getState: () => ({
      cancelAll: mocks.cancelAll,
    }),
  },
}));

import { useAuth } from "./auth-store";

function deferred<T>() {
  let resolve!: (value: T) => void;

  const promise = new Promise<T>((res) => {
    resolve = res;
  });

  return { promise, resolve };
}

describe("Authentication lifecycle", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.switchUserDatabase.mockResolvedValue(undefined);
    mocks.resetSession.mockResolvedValue(undefined);
  });

  it("ignores a stale session restore after a newer login", async () => {
    const staleRestore = deferred<{
      user: {
        id: string;
        email: string;
        name: string | null;
        createdAt: string;
      };
    }>();

    const loginUser = {
      id: "user-new",
      email: "new@example.com",
      name: "New User",
      createdAt: "2027-01-01T00:00:00.000Z",
    };

    mocks.apiRequest.mockImplementation((path: string) => {
      if (path === "/auth/me") {
        return staleRestore.promise;
      }

      if (path === "/auth/login") {
        return Promise.resolve({ user: loginUser });
      }

      throw new Error(`Unexpected API request: ${path}`);
    });

    const initPromise = useAuth.getState().init();

    const loginPromise = useAuth
      .getState()
      .login("new@example.com", "test-password");

    await loginPromise;

    expect(useAuth.getState().user).toEqual(loginUser);

    expect(mocks.switchUserDatabase).toHaveBeenCalledOnce();
    expect(mocks.switchUserDatabase).toHaveBeenCalledWith("user-new");

    staleRestore.resolve({
      user: {
        id: "user-old",
        email: "old@example.com",
        name: "Old User",
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    });

    await initPromise;

    expect(useAuth.getState().user).toEqual(loginUser);

    // The stale restore must not switch the database back.
    expect(mocks.switchUserDatabase).toHaveBeenCalledOnce();
    expect(mocks.switchUserDatabase).toHaveBeenCalledWith("user-new");
  });

  it("preserves the current user when login fails", async () => {
    const user = {
      id: "user-existing",
      email: "existing@example.com",
      name: "Existing User",
      createdAt: "2027-01-01T00:00:00.000Z",
    };

    useAuth.setState({
      user,
      loading: false,
      initialized: true,
    });

    mocks.apiRequest.mockRejectedValueOnce(
      new Error("Invalid credentials"),
    );

    await expect(
      useAuth.getState().login("wrong@example.com", "wrong-password"),
    ).rejects.toThrow("Invalid credentials");

    expect(useAuth.getState().user).toEqual(user);
    expect(mocks.switchUserDatabase).not.toHaveBeenCalled();
  });

  it("does not switch databases when registration fails", async () => {
    mocks.apiRequest.mockRejectedValueOnce(
      new Error("Email already registered"),
    );

    await expect(
      useAuth.getState().register(
        "existing@example.com",
        "test-password",
      ),
    ).rejects.toThrow("Email already registered");

    expect(mocks.switchUserDatabase).not.toHaveBeenCalled();
    expect(mocks.resetSession).not.toHaveBeenCalled();
  });

  it("recovers when login succeeds but database switching fails", async () => {
    const previousUser = {
      id: "user-existing",
      email: "existing@example.com",
      name: "Existing User",
      createdAt: "2027-01-01T00:00:00.000Z",
    };

    const newUser = {
      id: "user-new",
      email: "new@example.com",
      name: "New User",
      createdAt: "2027-01-01T00:00:00.000Z",
    };

    const switchError = new Error("Database switch failed");

    useAuth.setState({
      user: previousUser,
      loading: false,
      initialized: true,
    });

    mocks.apiRequest.mockImplementation((path: string) => {
      if (path === "/auth/login") {
        return Promise.resolve({ user: newUser });
      }

      if (path === "/auth/logout") {
        return Promise.resolve({ message: "Logged out" });
      }

      throw new Error(`Unexpected API request: ${path}`);
    });

    mocks.switchUserDatabase.mockImplementation((userId: string | null) => {
      if (userId === "user-new") {
        return Promise.reject(switchError);
      }

      return Promise.resolve();
    });

    await expect(
      useAuth.getState().login("new@example.com", "test-password"),
    ).rejects.toThrow("Database switch failed");

    expect(mocks.switchUserDatabase).toHaveBeenNthCalledWith(1, "user-new");
    expect(mocks.switchUserDatabase).toHaveBeenNthCalledWith(2, null);
    expect(mocks.resetSession).toHaveBeenCalledTimes(2);
    expect(mocks.resetUi).toHaveBeenCalledTimes(2);
    expect(mocks.cancelAll).toHaveBeenCalled();
    expect(mocks.apiRequest).toHaveBeenCalledWith(
      "/auth/logout",
      { method: "POST" },
    );
    expect(useAuth.getState().user).toBeNull();
  });

  it("recovers when registration succeeds but database switching fails", async () => {
    const newUser = {
      id: "user-registered",
      email: "registered@example.com",
      name: "Registered User",
      createdAt: "2027-01-01T00:00:00.000Z",
    };

    const switchError = new Error("Database switch failed");

    mocks.apiRequest.mockImplementation((path: string) => {
      if (path === "/auth/register") {
        return Promise.resolve({ user: newUser });
      }

      if (path === "/auth/logout") {
        return Promise.resolve({ message: "Logged out" });
      }

      throw new Error(`Unexpected API request: ${path}`);
    });

    mocks.switchUserDatabase.mockImplementation((userId: string | null) => {
      if (userId === "user-registered") {
        return Promise.reject(switchError);
      }

      return Promise.resolve();
    });

    await expect(
      useAuth.getState().register(
        "registered@example.com",
        "test-password",
        "Registered User",
      ),
    ).rejects.toThrow("Database switch failed");

    expect(mocks.switchUserDatabase).toHaveBeenNthCalledWith(
      1,
      "user-registered",
    );
    expect(mocks.switchUserDatabase).toHaveBeenNthCalledWith(2, null);
    expect(mocks.resetSession).toHaveBeenCalledTimes(2);
    expect(mocks.resetUi).toHaveBeenCalledTimes(2);
    expect(mocks.cancelAll).toHaveBeenCalled();
    expect(mocks.apiRequest).toHaveBeenCalledWith(
      "/auth/logout",
      { method: "POST" },
    );
    expect(useAuth.getState().user).toBeNull();
  });

  it("clears local authentication when the logout API fails", async () => {
    const user = {
      id: "user-existing",
      email: "existing@example.com",
      name: "Existing User",
      createdAt: "2027-01-01T00:00:00.000Z",
    };

    useAuth.setState({
      user,
      loading: false,
      initialized: true,
    });

    mocks.apiRequest.mockRejectedValueOnce(new Error("Network unavailable"));

    await expect(useAuth.getState().logout()).rejects.toThrow(
      "Network unavailable",
    );

    expect(mocks.cancelAll).toHaveBeenCalled();
    expect(mocks.resetSession).toHaveBeenCalled();
    expect(mocks.resetUi).toHaveBeenCalled();
    expect(mocks.switchUserDatabase).toHaveBeenCalledWith(null);
    expect(useAuth.getState().user).toBeNull();
  });
});
