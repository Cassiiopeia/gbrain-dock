// An AI tool whose own gbrain entry points somewhere else than gbrain-dock's server is reported, never changed.

import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { harnessCommand } from "../src/commands/harness.ts";
import { otherBrainOf, type OtherBrain } from "../src/harness/other-brain.ts";
import { mcpAddressOf } from "../src/harness/shared.ts";
import type { Finding } from "../src/harness/types.ts";
import { fakeGbrain, tempCtx } from "./engine-helpers.ts";

const DOCK_PORT = 3131;
const foreignEntry = (address: Finding["address"], state: Finding["state"] = "foreign"): Finding => ({ item: "mcp_entry", path: "~/.claude.json", owner: "user", state, address });

describe("where an MCP entry points", () => {
  test.each([
    ["an http url with a port", { type: "http", url: "http://127.0.0.1:4000/mcp" }, { kind: "http", host: "127.0.0.1", port: 4000 }],
    ["serverUrl of Antigravity", { serverUrl: "https://brain.example.com/mcp" }, { kind: "http", host: "brain.example.com", port: 443 }],
    ["a program with its arguments", { command: "gbrain", args: ["serve", "--engine", "pglite"] }, { kind: "program", command: "gbrain serve --engine pglite" }],
    ["a url a tool could not call", { url: "not a url" }, null],
    ["not an entry", "gbrain", null],
  ])("%s", (_name, entry, expected) => {
    expect(mcpAddressOf(entry)).toEqual(expected as ReturnType<typeof mcpAddressOf>);
  });

  test("a secret in the arguments of a program is masked", () => {
    const address = mcpAddressOf({ command: "gbrain", args: ["serve", "--token", "sk-live-0123456789abcdefghijkl"] });
    expect(address?.kind === "program" ? address.command : "").not.toContain("0123456789abcdefghijkl");
  });
});

describe("the notice for a tool that uses another brain", () => {
  test("the entry of gbrain-dock's own port is no other brain, any other address or program is", () => {
    expect(otherBrainOf([foreignEntry({ kind: "http", host: "127.0.0.1", port: DOCK_PORT })], DOCK_PORT)).toBeNull();
    expect(otherBrainOf([foreignEntry({ kind: "http", host: "localhost", port: DOCK_PORT })], DOCK_PORT)).toBeNull();
    expect(otherBrainOf([foreignEntry({ kind: "http", host: "127.0.0.1", port: 4000 })], DOCK_PORT)).toMatchObject({ kind: "http", port: 4000, dockPort: DOCK_PORT });
    expect(otherBrainOf([foreignEntry({ kind: "http", host: "brain.example.com", port: DOCK_PORT })], DOCK_PORT)).toMatchObject({ kind: "http", host: "brain.example.com" });
    expect(otherBrainOf([foreignEntry({ kind: "program", command: "gbrain serve" }, "official")], DOCK_PORT)).toMatchObject({ kind: "program", command: "gbrain serve" });
  });

  test("an entry gbrain-dock wrote, or none, is no other brain", () => {
    expect(otherBrainOf([{ item: "mcp_entry", path: "p", owner: "gbrain-dock", state: "managed" }], DOCK_PORT)).toBeNull();
    expect(otherBrainOf([], DOCK_PORT)).toBeNull();
  });

  test("harness status names the tool's own entry; nothing in the tool's files changes", async () => {
    const ctx = tempCtx();
    mkdirSync(join(ctx.home, ".claude"), { recursive: true });
    writeFileSync(join(ctx.home, ".claude", "settings.json"), "{}");
    const claudeJson = join(ctx.home, ".claude.json");
    const own = JSON.stringify({ mcpServers: { gbrain: { command: "gbrain", args: ["serve"] } } }, null, 2);
    writeFileSync(claudeJson, own);
    const status = await harnessCommand(ctx, { action: "status", harness: "claude-code" }, { gbrain: fakeGbrain(() => ({})) });
    const targets = (status.data as { harnesses: { targets: { otherBrain: OtherBrain | null }[] }[] }).harnesses[0].targets;
    expect(targets[0].otherBrain).toMatchObject({ kind: "program", command: "gbrain serve", path: claudeJson, dockPort: ctx.config.port });
    expect(readFileSync(claudeJson, "utf8")).toBe(own);
  });
});
