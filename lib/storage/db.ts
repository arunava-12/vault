import Dexie, { type EntityTable } from "dexie";
import type {
  AppSettings,
  FileEntry,
  FolderEntry,
  UploadResumeRecord,
  VaultRecord,
} from "@/types";

type KV<T> = { key: string; value: T };

/** Non-extractable vault key stored in IndexedDB. */
export type RememberedKey = {
  key: CryptoKey;
  expiresAt: number;
};

export class DatDB extends Dexie {
  files!: EntityTable<FileEntry, "id">;
  folders!: EntityTable<FolderEntry, "id">;
  settings!: EntityTable<KV<AppSettings>, "key">;
  vault!: EntityTable<KV<VaultRecord | RememberedKey>, "key">;
  uploads!: EntityTable<UploadResumeRecord, "key">;
  thumbs!: EntityTable<{ id: string; blob: Blob | null }, "id">;

  constructor(databaseName: string) {
    super(databaseName);

    this.version(1).stores({
      files: "id, parentId",
      folders: "id, parentId",
      settings: "key",
      vault: "key",
      uploads: "key",
    });

    this.version(2).stores({
      thumbs: "id",
    });
  }
}

// Unauthenticated users never access the legacy "vault" database.
let activeUserId: string | null = null;

export let db = new DatDB("vault-anonymous");

/**
 * Switch IndexedDB to the database belonging to the authenticated Vault user.
 * Passing null switches to isolated unauthenticated storage.
 */
export async function switchUserDatabase(userId: string | null): Promise<void> {
  if (activeUserId === userId) return;

  const databaseName = userId ? `vault-user-${userId}` : "vault-anonymous";

  db.close();
  db = new DatDB(databaseName);
  activeUserId = userId;
}

export const DEFAULT_SETTINGS: AppSettings = {
  defaultView: "grid",
  sort: { key: "name", dir: "asc" },
  autoLockMinutes: 0,
};

export async function getSettings(database: DatDB = db): Promise<AppSettings> {
  const row = await database.settings.get("app");
  return { ...DEFAULT_SETTINGS, ...row?.value };
}

export async function saveSettings(
  patch: Partial<AppSettings>,
  database: DatDB = db,
): Promise<void> {
  const cur = await getSettings(database);

  await database.settings.put({
    key: "app",
    value: { ...cur, ...patch },
  });
}
