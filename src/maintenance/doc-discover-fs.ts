// The real file system calls of the folder scan (listing names and reading size/time only; no file is opened).

import { readdir, stat } from "node:fs/promises";
import type { FsOps } from "./doc-discover-types.ts";

export const nodeFs: FsOps = {
  readdir: (path) => readdir(path, { withFileTypes: true }),
  async stat(path) {
    const info = await stat(path);
    return { size: info.size, mtimeMs: info.mtimeMs };
  },
};
