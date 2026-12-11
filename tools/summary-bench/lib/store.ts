// Result files: small JSON documents written atomically so an interrupted stage can resume from them.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export class Store {
  constructor(readonly dir: string) {
    mkdirSync(dir, { recursive: true });
  }

  path(name: string): string {
    return join(this.dir, name);
  }

  has(name: string): boolean {
    return existsSync(this.path(name));
  }

  read<T>(name: string, fallback: T): T {
    if (!this.has(name)) return fallback;
    return JSON.parse(readFileSync(this.path(name), "utf8")) as T;
  }

  write(name: string, value: unknown): void {
    const target = this.path(name);
    mkdirSync(dirname(target), { recursive: true });
    const tmp = `${target}.tmp`;
    writeFileSync(tmp, JSON.stringify(value));
    renameSync(tmp, target);
  }

  writeText(name: string, text: string): void {
    writeFileSync(this.path(name), text);
  }
}
