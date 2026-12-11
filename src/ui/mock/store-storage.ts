// Mock storage locations for the settings view (dev server --mock).

import { m } from "../../core/i18n.ts";
import { UNINSTALL_OPTIONS } from "../../core/uninstall-dialog.ts";
import { toStorageView } from "../engine-storage.ts";
import type { EngineAdapter, StorageLocation } from "../types.ts";

const MB = 1024 * 1024;

export function mockStorageMethods(): Pick<EngineAdapter, "getStorage" | "openStorage" | "cleanupStorage" | "getUninstallOptions" | "runUninstall"> {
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
        { key: "settings", label: m(UNINSTALL_OPTIONS[0].labelKey), paths: [locations[1]!.path], bytes: locations[1]!.bytes },
        { key: "brain", label: m(UNINSTALL_OPTIONS[1].labelKey), paths: [locations[3]!.path], bytes: locations[3]!.bytes },
        { key: "ollama", label: m(UNINSTALL_OPTIONS[2].labelKey), paths: [locations[5]!.path, locations[6]!.path], bytes: (locations[5]!.bytes ?? 0) + (locations[6]!.bytes ?? 0) },
      ],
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
