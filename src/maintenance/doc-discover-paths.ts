// Path helpers of the folder discovery. Discovery works on forward-slash paths ("C:/Users/me/Documents"); the
// Windows long-path prefix (\\?\) and UNC shares are folded into that form and back only for file system calls.

const LONG_PATH_LIMIT = 240;
const MAX_PATH_CHARS = 32000;

/** "\\?\C:\x" -> "C:/x", "\\?\UNC\srv\share" -> "//srv/share", backslashes -> "/", duplicate and trailing slashes removed ("C:/" stays). */
export function normalizePath(path: string): string {
  let text = path.trim();
  if (/^\\\\\?\\UNC\\/i.test(text)) text = `\\\\${text.slice(8)}`;
  else if (text.startsWith("\\\\?\\") || text.startsWith("\\\\.\\")) text = text.slice(4);
  text = text.replace(/\\/g, "/");
  const unc = text.startsWith("//");
  text = text.replace(/\/{2,}/g, "/");
  if (unc) text = `/${text}`;
  if (text.length > 1 && text.endsWith("/")) text = text.replace(/\/+$/, "");
  if (/^[A-Za-z]:$/.test(text)) text += "/";
  return text || "/";
}

/** Comparison key: normalized and lower case (Windows and macOS file systems ignore case). */
export function pathKeyOf(path: string): string {
  return normalizePath(path).toLowerCase();
}

export function isUncPath(path: string): boolean {
  return normalizePath(path).startsWith("//");
}

export function joinPath(parent: string, name: string): string {
  return parent.endsWith("/") ? `${parent}${name}` : `${parent}/${name}`;
}

export function baseName(path: string): string {
  const clean = normalizePath(path);
  const index = clean.lastIndexOf("/");
  return index < 0 || clean.length === 1 ? clean : clean.slice(index + 1) || clean;
}

/** Parent folder, or null at a drive root, a share root or "/". */
export function parentOf(path: string): string | null {
  const clean = normalizePath(path);
  if (/^[A-Za-z]:\/$/.test(clean) || clean === "/") return null;
  const index = clean.lastIndexOf("/");
  if (index < 0) return null;
  if (index === 0) return "/";
  const parent = clean.slice(0, index);
  return /^[A-Za-z]:$/.test(parent) ? `${parent}/` : parent;
}

/** true when path is folder itself or below it. */
export function isInside(path: string, folder: string): boolean {
  const a = pathKeyOf(path);
  const b = pathKeyOf(folder);
  if (a === b) return true;
  return a.startsWith(b.endsWith("/") ? b : `${b}/`);
}

/** Path for a file system call: past the classic limit a Windows drive path gets the \\?\ prefix; null when it is beyond any limit. */
export function toFsPath(path: string, windows = process.platform === "win32"): string | null {
  if (path.length > MAX_PATH_CHARS) return null;
  if (!windows || path.length < LONG_PATH_LIMIT || !/^[A-Za-z]:\//.test(path)) return windows ? path.replace(/\//g, "\\") : path;
  return `\\\\?\\${path.replace(/\//g, "\\")}`;
}

/** Masks the user's name in a path before it leaves the PC: the profile folder becomes "~", other occurrences of the name "<user>". */
export function maskUserPath(path: string, home: string, extraNames: readonly (string | undefined)[] = []): string {
  const clean = normalizePath(path);
  const profile = normalizePath(home);
  let masked = isInside(clean, profile) ? `~${clean.slice(profile.length)}` : clean;
  for (const user of new Set([baseName(profile), ...extraNames.map((name) => name?.trim() ?? "")])) {
    if (user.length < 2) continue;
    const escaped = user.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    masked = masked.replace(new RegExp(`(^|/)${escaped}(?=/|$)`, "gi"), "$1\u0001");
    // A longer name is also hidden inside other words ("johnsmith-docs"); a one- or two-letter one only as a whole segment.
    if (user.length >= 3) masked = masked.replace(new RegExp(escaped, "gi"), "\u0001");
  }
  // A placeholder keeps a later name from matching inside the "<user>" text of an earlier one.
  return masked.replace(/\u0001/g, "<user>");
}
