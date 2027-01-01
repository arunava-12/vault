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
});
