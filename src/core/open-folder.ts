// Shows a folder in the desktop file manager of the signed-in user (Explorer on Windows).

import { spawn } from "node:child_process";

export type FolderOpener = (folder: string) => void;

export const openFolderInExplorer: FolderOpener = (folder) => {
  const command = process.platform === "win32" ? "explorer.exe" : process.platform === "darwin" ? "open" : "xdg-open";
  const target = process.platform === "win32" ? folder.replace(/\//g, "\\") : folder;
  const child = spawn(command, [target], { detached: true, stdio: "ignore", windowsHide: false });
  // Explorer exits with 1 even when it opened the window; nothing to wait for.
  child.on("error", () => {});
  child.unref();
};

export type FileRevealer = (file: string) => void;

/** Shows one file selected in its folder (Explorer's /select); elsewhere it shows the folder. */
export const revealFileInExplorer: FileRevealer = (file) => {
  if (process.platform !== "win32") {
    openFolderInExplorer(file.replace(/[\\/][^\\/]*$/, ""));
    return;
  }
  // Explorer wants /select,"path" as one argument with the quotes kept; Node would escape them without the verbatim flag.
  const child = spawn("explorer.exe", [`/select,"${file.replace(/\//g, "\\")}"`], { detached: true, stdio: "ignore", windowsHide: false, windowsVerbatimArguments: true });
  // Explorer exits with 1 even when it opened the window; nothing to wait for.
  child.on("error", () => {});
  child.unref();
};
