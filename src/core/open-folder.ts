// Shows a folder in the desktop file manager of the signed-in user (Explorer on Windows, Finder on macOS).

import { spawn } from "node:child_process";
import { hostPlatform, type LaunchCommand } from "./platform.ts";

export type FolderOpener = (folder: string) => void;

function launch({ command, args, verbatim }: LaunchCommand): void {
  const child = spawn(command, args, { detached: true, stdio: "ignore", windowsHide: false, windowsVerbatimArguments: verbatim });
  // Explorer exits with 1 even when it opened the window; nothing to wait for.
  child.on("error", () => {});
  child.unref();
}

export const openFolderInExplorer: FolderOpener = (folder) => launch(hostPlatform.openFolderCommand(folder));

export type FileRevealer = (file: string) => void;

export const revealFileInExplorer: FileRevealer = (file) => launch(hostPlatform.revealCommand(file));
