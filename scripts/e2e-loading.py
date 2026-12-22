"""Restart scenario of the loading placeholders, on the built program in a headless browser.

The engine is frozen (SIGSTOP) while the Logs screen and the dashboard are open: every card must leave the grey
placeholder within the limit and offer Try again; after the engine is back the cards fill in without a reload.
macOS and Linux only. Needs Playwright Chromium.

    bun run build   # with GBRAIN_DOCK_TARGET for this computer
    python3 scripts/e2e-loading.py --exe dist/gbrain-dock --shots .tmp/loading
"""

import argparse
import os
import signal
import socket
import subprocess
import tempfile
import time
from pathlib import Path

# The page gives up on a read after 8 s (assets/ui/read-limit.js); the rest is room for slow machines.
PLACEHOLDER_LIMIT_MS = 12_000
RECOVERY_LIMIT_MS = 60_000


def free_port():
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


def config_set(exe, home, key, value):
    subprocess.run([exe, "config", "--set", f"{key}={value}", "--apply", "--home", home], check=True, capture_output=True)


def wait_for_port(port):
    for _ in range(120):
        with socket.socket() as probe:
            if probe.connect_ex(("127.0.0.1", port)) == 0:
                return
        time.sleep(0.5)
    raise SystemExit("the management page did not come up")


def count(page, selector):
    return page.locator(f"#content {selector}").count()


def check_view(page, server, view, shots):
    """One screen: freeze, open, fail within the limit, resume, fill in by itself."""
    os.kill(server.pid, signal.SIGSTOP)
    try:
        page.evaluate(f"location.hash = '#{view}'")
        page.wait_for_timeout(700)
        page.screenshot(path=shots / f"{view}-1-loading.png")
        page.wait_for_function("!document.querySelector('#content .skel')", timeout=PLACEHOLDER_LIMIT_MS)
        assert count(page, ".card-error") > 0, f"{view}: no card shows Could not load"
        assert count(page, ".card-error button") > 0, f"{view}: no Try again button"
        page.screenshot(path=shots / f"{view}-2-failed.png")
    finally:
        os.kill(server.pid, signal.SIGCONT)
    page.screenshot(path=shots / f"{view}-3-retrying.png")
    page.wait_for_function("!document.querySelector('#content .card-error, #content .skel')", timeout=RECOVERY_LIMIT_MS)
    page.screenshot(path=shots / f"{view}-4-loaded.png")
    print(f"ok  {view}: failed within {PLACEHOLDER_LIMIT_MS // 1000} s and filled in by itself")


def main():
    from playwright.sync_api import sync_playwright

    parser = argparse.ArgumentParser()
    parser.add_argument("--exe", default="dist/gbrain-dock")
    parser.add_argument("--shots", default=".tmp/loading")
    args = parser.parse_args()
    exe = str(Path(args.exe).resolve())
    shots = Path(args.shots)
    shots.mkdir(parents=True, exist_ok=True)
    env = {**os.environ, "GBRAIN_DOCK_HEADLESS": "1"}
    with tempfile.TemporaryDirectory() as home:
        port = free_port()
        for key, value in (("port", free_port()), ("uiPort", port), ("update.check", "false"), ("gbrain.autoUpdate", "false")):
            config_set(exe, home, key, value)
        server = subprocess.Popen([exe, "serve", "--home", home], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            wait_for_port(port)
            with sync_playwright() as pw:
                browser = pw.chromium.launch()
                page = browser.new_page()
                for view in ("logs", "dashboard"):
                    # A screen no launcher redirects from, so a new home stays on the pages under test
                    page.goto("about:blank")
                    page.goto(f"http://127.0.0.1:{port}/#update")
                    page.wait_for_timeout(2000)
                    check_view(page, server, view, shots)
                browser.close()
        finally:
            server.kill()
            server.wait()


if __name__ == "__main__":
    main()
