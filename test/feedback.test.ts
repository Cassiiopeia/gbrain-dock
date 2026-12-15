import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fitForUrl } from "../src/feedback/draft.ts";
import { MAX_URL_LENGTH, isFeedbackUrl } from "../src/feedback/constants.ts";
import { decodeImages } from "../src/feedback/images.ts";
import { forgetFeedback, isInsideReports, listSentFeedback, parseFeedbackInput, sendFeedback, type FeedbackDeps } from "../src/feedback/send.ts";
import type { FeedbackInput } from "../src/core/contract-feedback.ts";
import { makeMasker } from "../src/logs/mask.ts";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const input = (over: Partial<FeedbackInput> = {}): FeedbackInput => ({ kind: "bug", title: "Title", body: "Body", attachLogs: false, includeSystem: false, anonymous: true, sender: "", ...over });
const identity = (text: string) => text;

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function deps(opened: string[] = [], revealed: string[] = []): FeedbackDeps & { stateDir: string } {
  const stateDir = join(tmpdir(), `feedback-test-${Math.random().toString(36).slice(2)}`);
  mkdirSync(stateDir, { recursive: true });
  dirs.push(stateDir);
  return {
    stateDir,
    ctx: { stateDir, now: () => new Date("2026-12-11T09:00:00.000Z") },
    makeMask: async () => identity,
    system: { gbrainVersion: () => null, ollama: async () => null, harnesses: async () => [] },
    exportZip: async () => {
      const path = join(stateDir, "logs-test.zip");
      writeFileSync(path, "zip");
      return { path, filename: "logs-test.zip" };
    },
    openUrl: async (url) => (opened.push(url), true),
    revealFile: (path) => void revealed.push(path),
  };
}

describe("feedback address", () => {
  test("a long report is cut to fit the address limit and says so", () => {
    const parts = { input: input({ body: "word ".repeat(900) }), system: { lines: ["a: 1", "b: 2", "c: 3", "d: 4"], errors: ["e1", "e2"] }, attachments: [] };
    const { url, isShortened, draft } = fitForUrl(parts, identity);
    expect(url.length).toBeLessThanOrEqual(MAX_URL_LENGTH);
    expect(isShortened).toBe(true);
    expect(draft.description).toContain("word word");
  });

  test("a short report is left whole", () => {
    const { isShortened, draft } = fitForUrl({ input: input(), system: null, attachments: [] }, identity);
    expect(isShortened).toBe(false);
    expect(draft.labels).toEqual(["bug"]);
  });

  test("only issue pages of this project may be opened", () => {
    expect(isFeedbackUrl("https://github.com/Cassiiopeia/gbrain-dock/issues/new?title=x")).toBe(true);
    expect(isFeedbackUrl("https://github.com/other/repo/issues")).toBe(false);
    expect(isFeedbackUrl("http://github.com/Cassiiopeia/gbrain-dock/issues")).toBe(false);
    expect(isFeedbackUrl("javascript:alert(1)")).toBe(false);
  });
});

describe("feedback images", () => {
  test("the type comes from the first bytes, not the name, and names are made plain", () => {
    const [image] = decodeImages([{ name: "C:\\Users\\me\\shot one.exe", data: PNG.toString("base64") }]);
    expect(image!.mime).toBe("image/png");
    expect(image!.name).toBe("shot_one.png");
  });

  test("a file that is not an image is refused", () => {
    expect(() => decodeImages([{ name: "a.png", data: Buffer.from("not an image").toString("base64") }])).toThrow();
  });

  test("two images with one name get two names", () => {
    const data = PNG.toString("base64");
    const names = decodeImages([{ name: "a.png", data }, { name: "a.png", data }]).map((image) => image.name);
    expect(new Set(names).size).toBe(2);
  });
});

describe("sending feedback", () => {
  test("a private request cannot become a public draft", () => {
    expect(() => parseFeedbackInput({ ...input(), isPrivate: true })).toThrow();
    expect(parseFeedbackInput({ ...input(), isPrivate: false }).title).toBe("Title");
  });

  test("input is checked", () => {
    expect(() => parseFeedbackInput({ ...input(), title: " " })).toThrow();
    expect(() => parseFeedbackInput({ ...input(), anonymous: false, sender: "" })).toThrow();
  });

  test("screenshots and logs land in a local folder, the page opens and the entry can be forgotten", async () => {
    const opened: string[] = [];
    const revealed: string[] = [];
    const d = deps(opened, revealed);
    const result = await sendFeedback(d, input({ attachLogs: true, images: [{ name: "shot.png", data: PNG.toString("base64") }] }));
    expect(opened).toEqual([result.url]);
    expect(result.folder && readdirSync(result.folder).sort()).toEqual(["logs-test.zip", "shot.png"]);
    expect(result.zipPath).toBe(join(result.folder!, "logs-test.zip"));
    expect(existsSync(join(d.stateDir, "logs-test.zip"))).toBe(false);
    expect(revealed).toEqual([result.zipPath!]);
    const [entry] = listSentFeedback(d);
    expect(entry!.imagePaths).toEqual(result.imagePaths);
    expect(isInsideReports(d.stateDir, entry!.imagePaths[0]!)).toBe(true);
    expect(isInsideReports(d.stateDir, join(d.stateDir, "config.json"))).toBe(false);
    forgetFeedback(d, entry!.id);
    expect(listSentFeedback(d)).toEqual([]);
    expect(existsSync(result.folder!)).toBe(false);
  });

  test("a report without files creates no folder", async () => {
    const d = deps();
    const result = await sendFeedback(d, input());
    expect(result.folder).toBeNull();
    expect(listSentFeedback(d)[0]!.folder).toBeNull();
  });
});

describe("feedback without leaking or losing anything", () => {
  test("a stored key, a key-like line and the home folder never reach the address", () => {
    const secret = "gbrain_" + "Zq7".repeat(12);
    const mask = makeMasker({ home: "/Users/someone", installDir: "/opt/dock", stateDir: "/Users/someone/.gbrain-dock" }, [secret]);
    const body = `key was ${secret}\nAuthorization: Bearer abcdef0123456789abcdef0123456789\nat /Users/someone/notes.txt`;
    const { url } = fitForUrl({ input: input({ title: `failed ${secret}`, body }), system: null, attachments: [] }, mask);
    const text = decodeURIComponent(url);
    for (const leak of [secret, "abcdef0123456789abcdef0123456789", "/Users/someone"]) expect(text).not.toContain(leak);
  });

  test("a browser that cannot open keeps the log file and says so", async () => {
    const world = { ...deps(), openUrl: async () => false };
    const result = await sendFeedback(world, input({ attachLogs: true }));
    expect(result.isBrowserOpened).toBe(false);
    expect(existsSync(result.zipPath!)).toBe(true);
    expect(result.url).toContain("/issues/new");
  });
});
