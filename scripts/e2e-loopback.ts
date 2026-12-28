// What the browser and the local page's server say to each other, recorded from the loopback interface with tcpdump.
// Safari on a CI runner loads and runs a page but does not draw it, not even a one-line test page, so the check of the
// local page (e2e-local-page.ts) reads the requests there. Needs sudo without a password, which a macOS runner has.

import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, openSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Room for what arrives while tcpdump writes: with the system's own small buffer a burst of page files pushed requests out. */
const BUFFER_KIBIBYTES = "32768";
const TOKEN_LINE = /^X-GBRAIN-DOCK-Token: *(\S*)/im;
/** A packet starts with its time and the two ends: `12:00:00.000000 IP 127.0.0.1.52345 > 127.0.0.1.3132: Flags …` */
const PACKET = /^\d\d:\d\d:\d\d\.\d+ IP 127\.0\.0\.1\.(\d+) > 127\.0\.0\.1\.(\d+): .*$/gm;

export interface Exchange {
  request: string;
  status: number;
  hasToken: boolean;
}

export interface Recording {
  /** Safari's requests to this port so far, each with its answer. */
  read(port: number): Exchange[];
  stop(): void;
}

export async function recordLoopback(): Promise<Recording> {
  const file = join(mkdtempSync(join(tmpdir(), "loopback-")), "packets.txt");
  const out = openSync(file, "w");
  const recorder = spawn("sudo", ["-n", "tcpdump", "-i", process.platform === "darwin" ? "lo0" : "lo", "-n", "-l", "-A", "-s", "0", "-B", BUFFER_KIBIBYTES, "tcp"], { stdio: ["ignore", out, "ignore"] });
  await Bun.sleep(3000);
  return {
    read: (port) => exchanges(readFileSync(file, "latin1"), port),
    stop: () => void spawnSync("sudo", ["-n", "kill", String(recorder.pid)]),
  };
}

function exchanges(text: string, port: number): Exchange[] {
  const heads = [...text.matchAll(PACKET)];
  const waiting = new Map<number, Omit<Exchange, "status">>();
  const done: Exchange[] = [];
  heads.forEach((head, i) => {
    const [from, to] = [Number(head[1]), Number(head[2])];
    const body = text.slice(head.index! + head[0].length, heads[i + 1]?.index);
    const request = to === port && /(GET|POST|PUT|DELETE) (\/\S*) HTTP\/1\.1/.exec(body);
    if (request && /^User-Agent: .*Safari/im.test(body)) waiting.set(from, { request: `${request[1]} ${request[2]}`, hasToken: Boolean(TOKEN_LINE.exec(body)?.[1]) });
    const status = from === port && /HTTP\/1\.1 (\d{3})/.exec(body);
    const asked = waiting.get(to);
    if (!status || !asked) return;
    waiting.delete(to);
    done.push({ ...asked, status: Number(status[1]) });
  });
  return done;
}
