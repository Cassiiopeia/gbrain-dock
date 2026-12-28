"""Release gate: the built program must show its first screen. Usage: release-gate.py <executable>

Serves the program in a throwaway home, opens it in the installed Chrome and fails (exit 1) when a page script
or style is not answered with 200, the first setup screen does not appear, or the page logs an error.
The page is opened as the program opens it: with a one-time code asked for with this home's token file (src/ui/session.ts).
"""
import json
import os
import pathlib
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request

from playwright.sync_api import sync_playwright

# Long limits: the first start of an Intel build under Rosetta is translated first and takes far longer than 30 s
COMMAND_WAIT_SECONDS = 120
SERVER_WAIT_SECONDS = 90
SCREEN_WAIT_MILLISECONDS = 30_000
# Fake AI server address: a port nothing listens on, so a test run never reaches a real one
CLOSED_OLLAMA_URL = "http://127.0.0.1:1"


def free_port():
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


def wait_until_served(url, server):
    deadline = time.time() + SERVER_WAIT_SECONDS
    while time.time() < deadline:
        if server.poll() is not None:
            raise SystemExit(f"gate: serve exited with code {server.returncode} before answering")
        try:
            urllib.request.urlopen(url, timeout=2)
            return
        except OSError:
            time.sleep(0.5)
    raise SystemExit(f"gate: no answer from {url} within {SERVER_WAIT_SECONDS} s")


def with_session_code(url, home):
    token = next(pathlib.Path(home).rglob("run/ui-token")).read_text(encoding="utf-8").strip()
    headers = {"X-GBRAIN-DOCK-Token": token, "Content-Type": "application/json"}
    request = urllib.request.Request(f"{url}api/session/code", data=b"{}", headers=headers, method="POST")
    with urllib.request.urlopen(request, timeout=10) as answer:
        return f"{url}#~k={json.load(answer)['data']['code']}"


def stop_tree(server):
    if server.poll() is not None:
        return
    if os.name == "nt":
        subprocess.run(["taskkill", "/F", "/T", "/PID", str(server.pid)], capture_output=True)
    else:
        server.terminate()
    server.wait(timeout=20)


def screen_problems(url):
    problems = []
    loaded = []
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel="chrome")
        page = browser.new_page()

        def check_response(response):
            path = response.url.split("?")[0]
            if path.endswith((".js", ".css")):
                loaded.append(path)
                if response.status != 200:
                    problems.append(f"{response.status} {path}")

        page.on("response", check_response)
        page.on("pageerror", lambda error: problems.append(f"page error: {error}"))
        page.on("console", lambda line: line.type == "error" and problems.append(f"console: {line.text} {line.location.get('url', '')}"))
        page.goto(url)
        try:
            # First setup screen of a new home: a title and its start button, with the loading state gone
            page.locator("[data-fs=start]").click(trial=True, timeout=SCREEN_WAIT_MILLISECONDS)
            title = page.locator("h1:visible").first.inner_text(timeout=5000).strip()
            print(f"gate: first screen title: {title}")
            if not title:
                problems.append("the first screen has no title")
        except Exception as error:
            shown = " ".join(page.locator("body").inner_text().split())[:200]
            problems.append(f"the first screen did not appear ({type(error).__name__}); shown: {shown}")
        browser.close()
    print(f"gate: {len(loaded)} scripts and styles loaded")
    if not loaded:
        problems.append("no script or style was loaded")
    return problems


def main():
    executable = os.path.abspath(sys.argv[1])
    home = tempfile.mkdtemp(prefix="gbrain-dock-gate-")
    environment = {**os.environ, "HOME": home, "USERPROFILE": home, "GBRAIN_DOCK_HEADLESS": "1"}
    port = free_port()
    server = None
    try:
        for setting in (f"uiPort={port}", f"port={free_port()}", f"ollama.url={CLOSED_OLLAMA_URL}", "language=en"):
            subprocess.run([executable, "config", "--set", setting, "--apply", "--home", home], env=environment, check=True, capture_output=True, timeout=COMMAND_WAIT_SECONDS)
        server = subprocess.Popen([executable, "serve", "--home", home], env=environment, cwd=home, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        url = f"http://127.0.0.1:{port}/"
        wait_until_served(url, server)
        problems = screen_problems(with_session_code(url, home))
    finally:
        if server:
            stop_tree(server)
        shutil.rmtree(home, ignore_errors=True)
    for problem in problems:
        print(f"::error::gate: {problem}")
    print("gate: FAILED" if problems else "gate: passed")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
