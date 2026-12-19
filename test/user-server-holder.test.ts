// A Postgres brain has no lock file: the user's own running gbrain server is found by its command line, and gbrain-dock starts no second one.

import { describe, expect, test } from "bun:test";
import { findServeHttpHolder } from "../src/serve/user-server-holder.ts";

const row = (pid: number, commandLine: string) => ({ pid, commandLine });

describe("finding the user's gbrain server in the process list", () => {
  test("bun running gbrain's cli.ts with serve --http: the holder, with its port", () => {
    const holder = findServeHttpHolder([row(10, "/usr/bin/vim notes.md"), row(22639, "/Users/me/.bun/bin/bun /Users/me/.bun/install/global/node_modules/gbrain/src/cli.ts serve --http --port 3134 --bind 127.0.0.1")], []);
    expect(holder).toEqual({ pid: 22639, isServe: true, isHttp: true, port: 3134 });
  });

});
