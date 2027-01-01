import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getSettings: vi.fn(),
  saveSettings: vi.fn(),
}));

vi.mock("@/lib/storage/db", () => ({
  getSettings: mocks.getSettings,
  saveSettings: mocks.saveSettings,
}));

import { useUi } from "./ui-store";

function deferred<T>() {
  let resolve!: (value: T) => void;

  const promise = new Promise<T>((res) => {
    resolve = res;
  });

  return { promise, resolve };
}

describe("UI account isolation", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    useUi.getState().resetForAccountSwitch();
  });

  it("ignores stale preferences loaded before an account switch", async () => {
    const staleSettings = deferred<{
      defaultView: "list";
      sort: { key: "size"; dir: "desc" };
      autoLockMinutes: number;
    }>();

    mocks.getSettings.mockReturnValue(staleSettings.promise);

    const loadPromise = useUi.getState().loadPrefs();

    // Simulate switching to another Vault account.
    useUi.getState().resetForAccountSwitch();

    staleSettings.resolve({
      defaultView: "list",
      sort: { key: "size", dir: "desc" },
      autoLockMinutes: 0,
    });

    await loadPromise;

    expect(useUi.getState().view).toBe("grid");
    expect(useUi.getState().sort).toEqual({
      key: "name",
      dir: "asc",
    });
  });

  it("persists view and sort changes through the settings API", () => {
    useUi.getState().setView("list");

    expect(mocks.saveSettings).toHaveBeenCalledWith({
      defaultView: "list",
    });

    const sort = { key: "size", dir: "desc" } as const;

    useUi.getState().setSort(sort);

    expect(mocks.saveSettings).toHaveBeenCalledWith({ sort });
  });
});
