// The documents-in-use case of e2e.ts: another program holds a documents folder, then one changed file, without sharing it.
// The run and the folder's row have to say so in words, and the pages have to stay. Windows only: other systems do not lock this way.

import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Helpers } from "./e2e-network-folder.ts";

const OPEN_WITHOUT_SHARING = `
Add-Type -Name File -Namespace Held -MemberDefinition '[DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] public static extern IntPtr CreateFile(string name, uint access, uint share, IntPtr security, uint disposition, uint flags, IntPtr template);'
$handle = [Held.File]::CreateFile($env:HELD_PATH, 2147483648, 0, [IntPtr]::Zero, 3, 0x02000000, [IntPtr]::Zero)
"handle $handle"
[Console]::In.ReadLine() | Out-Null
`;

/** Keeps a file or folder open the way a program does that lets nobody else read it. */
async function hold(path: string): Promise<ChildProcess> {
  const holder = spawn("powershell", ["-NoProfile", "-Command", OPEN_WITHOUT_SHARING], { env: { ...process.env, HELD_PATH: path }, stdio: ["pipe", "pipe", "inherit"] });
  const said = await new Promise<string>((resolve) => holder.stdout!.once("data", (data) => resolve(String(data).trim())));
  console.log(`    held ${path}: ${said}`);
  return holder;
}

async function release(holder: ChildProcess): Promise<void> {
  const ended = new Promise((resolve) => holder.once("exit", resolve));
  holder.stdin!.end("\n");
  await ended;
}

export async function documentsInUse({ sandbox, removeSandbox, configure, install, run, healthy, maintain, check, stateDir, docsDir }: Helpers): Promise<void> {
  const box = sandbox("in-use");
  try {
    await configure(box);
    const docs = docsDir(box);
    const page = (name: string, text: string) => writeFileSync(join(docs, `${name}.md`), `# ${name}\n\n${text}\n`);
    for (const name of ["one", "two", "three"]) page(name, `made-up text of ${name}`);
    await run(box, ["config", "--set", `docsFolders=${JSON.stringify([{ path: docs, source: "common", extensions: [".md"] }])}`, "--apply"]);
    await install(box);
    await run(box, []);
    await healthy(box);
    const log = join(stateDir(box), "logs", "maintenance.log");
    let read = 0;
    const importNow = async (label: string) => {
      const last = await maintain(box);
      const added = readFileSync(log, "utf8").slice(read);
      read += added.length;
      const steps = last.steps.filter((step: any) => step.name === "import");
      console.log(`    ${label}: ${JSON.stringify(steps)}`);
      console.log(`      issues: ${JSON.stringify(last.issues)}`);
      for (const line of added.split(/\r?\n/).filter((text) => /EBUSY|EPERM|EACCES|"(imported|unchanged|errors)"/.test(text))) console.log(`      gbrain: ${line.trim().slice(0, 300)}`);
      return { steps, said: [...last.issues, ...steps.map((step: any) => step.detail)].join(" ") };
    };
    const first = await importNow("first import");
    check(first.steps.every((step: any) => step.result !== "failed"), "the first import has no failures");

    page("two", "made-up text of two, second edition");
    const folder = await hold(docs);
    const plan = await run(box, ["ingest"]);
    console.log(`    the folder's row: ${JSON.stringify(plan.data?.unreadable)}`);
    const held = await importNow("the folder is held");
    await release(folder);
    check(/another program is using it/.test(held.said), "a held folder: the run says that another program is using it");
    check(!/see the logs/.test(held.said), "a held folder: the reason is not left to the logs");

    page("three", "made-up text of three, second edition");
    const file = await hold(join(docs, "three.md"));
    const partly = await importNow("one changed file is held");
    await release(file);
    check(/three|another program|could not be read/i.test(partly.said), "a held file: the run says which file or why");
    check(!/see the logs/.test(partly.said), "a held file: the reason is not left to the logs");

    const after = await importNow("both let go");
    check(after.steps.every((step: any) => step.result !== "failed"), "after both are let go the import has no failures");
  } finally {
    await removeSandbox(box);
  }
}
