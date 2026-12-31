// A Postgres brain has no lock file: a running gbrain server is taken as its holder only when this home's AI tools use it.

import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { listServeHttpHolders, readBrainHolderOrUserServer } from "../src/serve/user-server-holder.ts";
import { homeWithGbrain } from "./gbrain-update-fixtures.ts";

const row = (pid: number, commandLine: string) => ({ pid, commandLine });

describe("finding the user's gbrain server in the process list", () => {
  test("bun running gbrain's cli.ts with serve --http: the holder, with its port", () => {
    const [holder] = listServeHttpHolders([row(10, "/usr/bin/vim notes.md"), row(22639, "/Users/me/.bun/bin/bun /Users/me/.bun/install/global/node_modules/gbrain/src/cli.ts serve --http --port 3134 --bind 127.0.0.1")], []);
    expect(holder).toEqual({ pid: 22639, isServe: true, isHttp: true, port: 3134 });
  });

  // Win32_Process.CommandLine keeps the quotes of the program and script paths
  test.each([
    '"C:\\Users\\me\\.bun\\bin\\bun.exe" "C:\\Users\\me\\.bun\\install\\global\\node_modules\\gbrain\\src\\cli.ts" serve --http --port 3134',
    '"C:\\Program Files\\gbrain\\gbrain.exe" serve --http --port 3134',
    'C:\\tools\\gbrain.cmd "serve" "--http" "--port" "3134"',
  ])("quoted words on Windows: %s", (commandLine) => {
    expect(listServeHttpHolders([row(7, commandLine)], [])).toEqual([{ pid: 7, isServe: true, isHttp: true, port: 3134 }]);
  });

  test("a server is the holder only when it is shown to have this brain open", async () => {
    const ctx = homeWithGbrain({ isUserInstalled: true });
    const other = row(31, "bun /other/.bun/install/global/node_modules/gbrain/src/cli.ts serve --http --port 4731");
    const listProcesses = async () => [other];
    // PGlite: a free lock means nobody has this brain open, whatever else runs
    expect(await readBrainHolderOrUserServer(ctx, [], { listProcesses })).toBeNull();
    writeFileSync(join(ctx.gbrainHome, ".gbrain", "config.json"), JSON.stringify({ engine: "postgres", database_url: "postgresql://127.0.0.1:5432/brain" }));
    expect(await readBrainHolderOrUserServer(ctx, [], { listProcesses })).toBeNull();
    writeFileSync(join(ctx.home, ".claude.json"), JSON.stringify({ mcpServers: { gbrain: { url: "http://127.0.0.1:4731/mcp" } } }));
    expect(await readBrainHolderOrUserServer(ctx, [], { listProcesses })).toMatchObject({ pid: 31, port: 4731 });
  });
});
