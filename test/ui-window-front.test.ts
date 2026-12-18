import { describe, expect, test } from "bun:test";
import { bringToFront, describeFront, type FrontOps } from "../src/ui/window/front.ts";
import { isTitleBarReachable, moveRectIntoView, packPoint, type Rect } from "../src/ui/window/placement.ts";

const PRIMARY: Rect = { left: 0, top: 0, right: 1920, bottom: 1040 };
const RIGHT_OF_PRIMARY: Rect = { left: 1920, top: 0, right: 3840, bottom: 1040 };
const noPause = async () => {};

describe("window position: moved into the monitor work areas", () => {
  test("a window that is fully on a monitor stays where it is", () => {
    expect(moveRectIntoView({ left: 100, top: 80, right: 1280, bottom: 900 }, [PRIMARY])).toBeNull();
  });

  test("a window straddling two monitors with its title bar on one of them stays", () => {
    const rect = { left: 1500, top: 100, right: 2680, bottom: 920 };
    expect(moveRectIntoView(rect, [PRIMARY, RIGHT_OF_PRIMARY])).toBeNull();
  });

  test("saved on a monitor that is gone: moved onto the remaining one, size kept", () => {
    const savedOnSecondMonitor = { left: 2100, top: 200, right: 3280, bottom: 1020 };
    expect(moveRectIntoView(savedOnSecondMonitor, [PRIMARY])).toEqual({ left: 740, top: 200, right: 1920, bottom: 1020 });
  });

  test("saved above and left of every monitor: moved to the nearest corner", () => {
    expect(moveRectIntoView({ left: -3000, top: -2000, right: -1820, bottom: -1180 }, [PRIMARY])).toEqual({ left: 0, top: 0, right: 1180, bottom: 820 });
  });

  test("a title bar hidden above the work area or with only a sliver showing is not reachable", () => {
    expect(isTitleBarReachable({ left: 100, top: -30, right: 1280, bottom: 790 }, PRIMARY)).toBe(false);
    expect(isTitleBarReachable({ left: -1100, top: 100, right: 80, bottom: 920 }, PRIMARY)).toBe(false);
    expect(isTitleBarReachable({ left: -1000, top: 100, right: 180, bottom: 920 }, PRIMARY)).toBe(true);
    expect(isTitleBarReachable({ left: 100, top: 1030, right: 1280, bottom: 1850 }, PRIMARY)).toBe(false);
  });

  test("a window larger than the work area shrinks to it; no monitor information leaves it alone", () => {
    expect(moveRectIntoView({ left: 5000, top: 5000, right: 7000, bottom: 6200 }, [PRIMARY])).toEqual({ left: 0, top: 0, right: 1920, bottom: 1040 });
    expect(moveRectIntoView({ left: 5000, top: 5000, right: 6180, bottom: 5820 }, [])).toBeNull();
  });

  test("a point is packed with x in the low and y in the high 32 bits, negative values included", () => {
    expect(packPoint(100, 200)).toBe((200n << 32n) | 100n);
    expect(BigInt.asUintN(32, packPoint(-5, 7))).toBe(BigInt.asUintN(32, -5n));
    expect(packPoint(-5, -7) >> 32n).toBe(-7n);
  });
});

/** Fake window operations: the foreground switch succeeds at the named step (never when the step is null). */
function fakeWindow(options: { isMinimized?: boolean; foregroundAt?: "request" | "attached" | "raise" | null; isVisibleAtCenter?: boolean; failing?: string }) {
  const calls: string[] = [];
  let foreground = false;
  const step = (name: string, grants: boolean) => {
    calls.push(name);
    if (options.failing === name) throw new Error(`${name} broke`);
    if (grants && options.foregroundAt === (name === "requestForeground" ? "request" : name === "attached" ? "attached" : "raise")) foreground = true;
  };
  const ops: FrontOps = {
    isMinimized: () => options.isMinimized ?? false,
    showOrRestore: () => step(options.isMinimized ? "restore" : "show", false),
    moveIntoView: () => null,
    isForeground: () => foreground,
    requestForeground: () => step("requestForeground", true),
    requestForegroundWithInputAttached: () => step("attached", true),
    raiseAboveOthers: () => (step("raise", true), true),
    flashTaskbarButton: () => step("flash", false),
    isVisibleAtCenter: () => options.isVisibleAtCenter ?? false,
  };
  return { ops, calls };
}

describe("bring the window to the front", () => {
  test("a minimized window is restored and the first foreground request is enough when Windows allows it", async () => {
    const { ops, calls } = fakeWindow({ isMinimized: true, foregroundAt: "request" });
    const result = await bringToFront(ops, noPause);
    expect(result.state).toBe("foreground");
    expect(result.steps[0]).toBe("restored");
    expect(calls).toEqual(["restore", "requestForeground"]);
  });

  test("when the first request is refused, attaching input is tried before anything is raised", async () => {
    const { ops, calls } = fakeWindow({ foregroundAt: "attached" });
    const result = await bringToFront(ops, noPause);
    expect(result.state).toBe("foreground");
    expect(calls).toEqual(["show", "requestForeground", "attached"]);
    expect(result.steps).toContain("foreground request refused");
  });

  test("still refused: raised and flashed, then judged by what is really visible, never claimed as foreground", async () => {
    const covered = await bringToFront(fakeWindow({ foregroundAt: null, isVisibleAtCenter: false }).ops, noPause);
    expect(covered.state).toBe("behind");
    expect(covered.steps).toEqual(["shown", "foreground request refused", "still refused after attaching input", "raised above other windows", "taskbar flash requested"]);
    const raised = await bringToFront(fakeWindow({ foregroundAt: null, isVisibleAtCenter: true }).ops, noPause);
    expect(raised.state).toBe("on-top");
  });

  test("a failing call is noted and the sequence still ends with a verdict", async () => {
    const { ops } = fakeWindow({ foregroundAt: null, failing: "requestForeground" });
    const result = await bringToFront(ops, noPause);
    expect(result.state).toBe("behind");
    expect(result.steps.some((line) => line.startsWith("foreground request failed: requestForeground broke"))).toBe(true);
  });

  test("the log line names the real outcome", () => {
    expect(describeFront({ state: "foreground", steps: ["shown"] })).toStartWith("in front (foreground window)");
    expect(describeFront({ state: "on-top", steps: [] })).toContain("not active");
    expect(describeFront({ state: "behind", steps: ["shown"] })).toStartWith("still behind other windows");
  });
});
