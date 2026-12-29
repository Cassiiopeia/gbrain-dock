// Docs folder model: conversion of the older settings, "*" expansion, the <home>\gbrain default and per-folder state.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { configPath, DEFAULT_CONFIG } from "../src/core/config.ts";
import { importArgs } from "../src/maintenance/ingest.ts";
import { tempCtx } from "./engine-helpers.ts";


describe("migrateDocsConfig", () => {

  test("loadConfig converts once: the file is rewritten in the new form and the original kept", () => {
    const ctx = tempCtx({ config: { docsFolders: ["D:/docs"], ingest: { source: "common", copyDocsRoots: ["D:/wt/*/docs"], copyDocsTarget: "D:/docs/copy" } } });
    expect(ctx.config.docsFolders.map((entry) => entry.path)).toEqual(["D:/docs", "D:/wt/*/docs"]);
    const saved = JSON.parse(readFileSync(configPath(ctx.stateDir), "utf8"));
    expect(saved.docsFolders[0]).toEqual({ path: "D:/docs", source: "common", extensions: [".md"], exclude: ["copy"], copyFolder: "D:/docs/copy" });
    expect(saved.ingest).toEqual({ source: "common" });
    expect(JSON.parse(readFileSync(`${configPath(ctx.stateDir)}.pre-docs-folders`, "utf8")).ingest.copyDocsTarget).toBe("D:/docs/copy");
  });

});

// A brain made without embeddings refuses an import that asks for vectors; the embed step adds them later
test("the documents import never asks gbrain for embeddings", () => {
  expect(importArgs(DEFAULT_CONFIG, { source: "common", folder: "docs" })).toContain("--no-embed");
});
