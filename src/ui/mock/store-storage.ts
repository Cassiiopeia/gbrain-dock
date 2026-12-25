// Mock storage locations for the settings view (dev server --mock).

import { isBackupSpaceEnough, neededBackupBytes } from "../../uninstall/backup.ts";
import { m } from "../../core/i18n.ts";
import { DISPLAY_NAME } from "../../core/product.ts";
import { UNINSTALL_OPTIONS } from "../../core/uninstall-dialog.ts";
import { toStorageView } from "../engine-storage.ts";
import type { EngineAdapter, StorageLocation } from "../types.ts";

const MB = 1024 * 1024;

const MOCK_FREE_BYTES = 300 * MB;

function mockBackup(choices: { settings: boolean; brain: boolean }) {
  const bytes = (choices.settings ? 3 * MB : 0) + (choices.brain ? 480 * MB : 0);
  return { dir: "/Users/me/gbrain-dock-uninstall-backup-20261219-120000", sources: [], bytes, neededBytes: neededBackupBytes(bytes), freeBytes: MOCK_FREE_BYTES, isNeeded: bytes > 0, isEnoughSpace: isBackupSpaceEnough(bytes, MOCK_FREE_BYTES) };
}

export function mockStorageMethods(): Pick<EngineAdapter, "getStorage" | "openStorage" | "cleanupStorage" | "getUninstallOptions" | "getUninstallPlan" | "runUninstall"> {
  const locations: StorageLocation[] = [
    { id: "program", label: "Program (executable, bundled bun, download cache)", path: "C:\\Users\\me\\AppData\\Local\\gbrain-dock", exists: true, bytes: 210 * MB, onUninstall: "removed" },
    { id: "data", label: "App data (settings, encrypted keys, logs, receipts)", path: "C:\\Users\\me\\.gbrain-dock", exists: true, bytes: 950 * MB, onUninstall: "kept" },
    { id: "backups", label: "Backups (brain before a gbrain update, original AI tool files)", path: "C:\\Users\\me\\.gbrain-dock\\backups", exists: true, bytes: 900 * MB, onUninstall: "kept" },
    { id: "brain", label: "Brain (gbrain default location)", path: "C:\\Users\\me\\.gbrain", exists: true, bytes: 480 * MB, onUninstall: "kept" },
    { id: "docs", label: "Default documents folder", path: "C:\\Users\\me\\gbrain", exists: true, bytes: 3 * MB, onUninstall: "kept" },
    { id: "ollama", label: "Ollama", path: "C:\\Users\\me\\AppData\\Local\\Programs\\Ollama", exists: true, bytes: 2300 * MB, onUninstall: "kept" },
    { id: "ollama-models", label: "Ollama models", path: "C:\\Users\\me\\.ollama\\models", exists: true, bytes: 594 * MB, onUninstall: "kept" },
  ];
  return {
    getStorage: async () => toStorageView(structuredClone(locations)),
    getUninstallOptions: async () => ({
      confirmName: "GBrain-Dock",
      options: [
        { key: "settings", label: m(UNINSTALL_OPTIONS[0].labelKey, { product: DISPLAY_NAME }), paths: [locations[1]!.path], bytes: locations[1]!.bytes },
        { key: "backups", label: m(UNINSTALL_OPTIONS[1].labelKey, { product: DISPLAY_NAME }), paths: [locations[2]!.path], bytes: locations[2]!.bytes },
        { key: "brain", label: m(UNINSTALL_OPTIONS[2].labelKey, { product: DISPLAY_NAME }), paths: [locations[3]!.path], bytes: locations[3]!.bytes },
        { key: "ollama", label: m(UNINSTALL_OPTIONS[3].labelKey, { product: DISPLAY_NAME }), paths: [locations[5]!.path, locations[6]!.path], bytes: (locations[5]!.bytes ?? 0) + (locations[6]!.bytes ?? 0) },
      ],
    }),
    // Mock plan: the program goes; the data gbrain-dock made goes only when chosen; the user's own things stay
    getUninstallPlan: async (choices) => ({
      deletes: [
        { id: "app", label: "The GBrain-Dock app", path: "/Applications/GBrain-Dock.app", bytes: 120 * MB },
        { id: "program-folder", label: "Program files", path: locations[0]!.path, bytes: locations[0]!.bytes },
        { id: "autostart", label: "The start-at-sign-in entry", path: null, bytes: null },
        ...(choices.settings ? [{ id: "settings", label: "GBrain-Dock settings, API key, logs", path: locations[1]!.path, bytes: locations[1]!.bytes }] : []),
        ...(choices.brain ? [{ id: "brain", label: "The brain gbrain-dock created", path: locations[3]!.path, bytes: locations[3]!.bytes }] : []),
      ],
      keeps: [
        ...(choices.settings ? [] : [{ id: "settings", label: "GBrain-Dock settings, API key, logs", path: locations[1]!.path, bytes: locations[1]!.bytes, reason: "Kept unless you also choose to delete the data GBrain-Dock created" }]),
        { id: "documents", label: "Your documents folder", path: locations[4]!.path, bytes: locations[4]!.bytes, reason: "Your files are never deleted" },
        { id: "your-gbrain", label: "Your own gbrain, its background jobs and its AI tool entries", path: null, bytes: null, reason: "Not created by GBrain-Dock, so it is never deleted" },
      ],
      // A disk with 300 MB free: the brain copy (480 MB) does not fit, settings alone do
      backup: mockBackup(choices),
      brainDeleteDirs: choices.brain ? [locations[3]!.path!] : [],
    }),
    runUninstall: async () => ({ started: true }),
    openStorage: async (id) => ({ opened: locations.find((row) => row.id === id)?.path ?? "" }),
    async cleanupStorage() {
      const backups = locations.find((row) => row.id === "backups")!;
      const freed = Math.max(0, (backups.bytes ?? 0) - 480 * MB);
      backups.bytes = (backups.bytes ?? 0) - freed;
      locations.find((row) => row.id === "data")!.bytes! -= freed;
      return { freedBytes: freed, removed: freed ? 3 : 0, storage: toStorageView(structuredClone(locations)) };
    },
  };
}
