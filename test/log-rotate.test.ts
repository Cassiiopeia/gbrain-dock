import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appendRotating, rotatedName, rotateLogFile } from "../src/core/log-rotate.ts";

function withTempDir(fn: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "dock-log-rotate-"));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("rotatedName appends the rotation index", () => {
  expect(rotatedName("app.log", 2)).toBe("app.log.2");
});

test("rotateLogFile returns false and leaves files untouched when missing or within maxBytes", () => {
  withTempDir((dir) => {
    const file = join(dir, "app.log");
    expect(rotateLogFile(file, { maxBytes: 10 })).toBe(false);
    expect(existsSync(file)).toBe(false);

    writeFileSync(file, "1234567890", "utf8");
    expect(rotateLogFile(file, { maxBytes: 10 })).toBe(false);
    expect(readFileSync(file, "utf8")).toBe("1234567890");
    expect(existsSync(rotatedName(file, 1))).toBe(false);
  });
});

test("rotateLogFile shifts existing rotated files and drops anything beyond keep", () => {
  withTempDir((dir) => {
    const file = join(dir, "app.log");
    writeFileSync(file, "first-overflow", "utf8");
    expect(rotateLogFile(file, { maxBytes: 10, keep: 2 })).toBe(true);
    expect(existsSync(file)).toBe(false);
    expect(readFileSync(rotatedName(file, 1), "utf8")).toBe("first-overflow");

    writeFileSync(file, "second-overflow", "utf8");
    expect(rotateLogFile(file, { maxBytes: 10, keep: 2 })).toBe(true);
    expect(readFileSync(rotatedName(file, 1), "utf8")).toBe("second-overflow");
    expect(readFileSync(rotatedName(file, 2), "utf8")).toBe("first-overflow");
    expect(existsSync(rotatedName(file, 3))).toBe(false);

    writeFileSync(file, "third-overflow", "utf8");
    expect(rotateLogFile(file, { maxBytes: 10, keep: 2 })).toBe(true);
    expect(readFileSync(rotatedName(file, 1), "utf8")).toBe("third-overflow");
    expect(readFileSync(rotatedName(file, 2), "utf8")).toBe("second-overflow");
    expect(existsSync(rotatedName(file, 3))).toBe(false);
  });
});

test("appendRotating creates missing parent directories, rotates when over maxBytes, and skips empty writes", () => {
  withTempDir((dir) => {
    const emptyTarget = join(dir, "empty", "app.log");
    expect(appendRotating(emptyTarget, "")).toBe(true);
    expect(existsSync(emptyTarget)).toBe(false);

    const logFile = join(dir, "nested", "app.log");
    for (let i = 1; i <= 5; i++) {
      expect(appendRotating(logFile, `write ${i} - 12345678901234567890`, { maxBytes: 10, keep: 2 })).toBe(true);
    }
    expect(readFileSync(logFile, "utf8").startsWith("write 5")).toBe(true);
    expect(readFileSync(rotatedName(logFile, 1), "utf8").startsWith("write 4")).toBe(true);
    expect(readFileSync(rotatedName(logFile, 2), "utf8").startsWith("write 3")).toBe(true);
    expect(existsSync(rotatedName(logFile, 3))).toBe(false);
  });
});
