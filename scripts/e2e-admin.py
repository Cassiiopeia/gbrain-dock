"""The Server screen (admin mode) on the built program, against a stand-in management server.

Every section is used the way a person does: state and control, configuration, device tokens, members and keys, team
stores, the log. No real server is contacted. macOS and Linux. Needs Playwright Chromium.

    bun run build   # with GBRAIN_DOCK_TARGET for this computer
    python3 scripts/e2e-admin.py --exe dist/gbrain-dock --shots .tmp/admin
"""

import argparse
import os
import socket
import subprocess
import tempfile
import time
from pathlib import Path

KEY = "stand-in-management-key"
DATABASE_PASSWORD = "stand-in-database-password"


def free_port():
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


def wait_for_port(port, what):
    for _ in range(120):
        with socket.socket() as probe:
            if probe.connect_ex(("127.0.0.1", port)) == 0:
                return
        time.sleep(0.5)
    raise SystemExit(f"{what} did not come up")


class Screen:
    """The Server screen in English: finds things by what a person reads."""

    def __init__(self, page, shots):
        self.page, self.shots, self.taken, self.secrets = page, shots, 0, []

    def ok(self, text):
        print(f"ok  {text}", flush=True)

    def shot(self, name):
        self.taken += 1
        # A toast left over from the step before would cover the picture
        self.page.wait_for_function("!document.querySelector('#toast-root .toast')")
        self.page.screenshot(path=self.shots / f"{self.taken:02}-{name}.png")

    def section(self, selector):
        return self.page.locator(selector)

    def row(self, selector, text):
        return self.section(selector).locator("tr", has=self.page.get_by_text(text, exact=True))

    def expect(self, locator, text):
        locator.filter(has_text=text).first.wait_for(timeout=15_000)

    def dialog(self, button, **fields):
        """Fills the open dialog and presses its button."""
        for field, value in fields.items():
            box = self.page.locator(f"#{field.replace('_', '-')}")
            if box.evaluate("element => element.tagName") == "SELECT":
                box.select_option(value)
            else:
                box.fill(value)
        self.page.locator("#modal-footer").get_by_role("button", name=button, exact=True).click()

    def shown_once(self, name, note="shown only now"):
        """A key or an address on screen: checks it is there with its note, then closes it."""
        value = self.page.locator("#modal-body input[readonly]").first
        value.wait_for(timeout=15_000)
        self.expect(self.section("#modal-body"), note)
        self.shot(name)
        self.secrets.append(value.input_value())
        self.page.locator("#modal-footer").get_by_role("button", name="Close", exact=True).click()
        return self.secrets[-1]


def check_status(screen):
    status = screen.section("#server-status")
    screen.expect(status, "Running")
    for text in ("0.43.7", "0.43.8", "gbrain-server", "Restart to use the installed version"):
        screen.expect(status, text)
    screen.shot("server")
    status.get_by_role("button", name="Stop", exact=True).click()
    screen.expect(screen.section("#modal-body"), "Everyone using this server loses access")
    screen.dialog("Stop")
    screen.expect(status, "Not running")
    screen.shot("stopped")
    status.get_by_role("button", name="Start", exact=True).click()
    screen.expect(status, "Responding")
    status.get_by_role("button", name="Restart", exact=True).click()
    screen.dialog("Restart")
    screen.expect(screen.section("#server-logs"), "service restart")
    with screen.page.context.expect_page() as opened:
        status.get_by_role("button", name="Open gbrain admin page").click()
    assert "/admin/auth/" in opened.value.url, opened.value.url
    opened.value.close()
    screen.ok("A  state, versions, service name; stop, start, restart; gbrain admin page opens")


def check_config(screen):
    config = screen.section("#server-config")
    for text in ("postgres", "db.example.test:5432 / gbrain", "gbrain_app", "text-embedding-3-small · 1536", "http://127.0.0.1:3131", "Ready"):
        screen.expect(config, text)
    assert config.locator("button, input, select").count() == 0, "the configuration can be edited"
    screen.ok("B  engine, database, account, model, internal address, admin token; nothing to edit")


def check_tokens(screen):
    area = "#server-tokens"
    screen.section(area).get_by_role("button", name="Connect a new device").click()
    screen.dialog("Create", device_name="new-phone", device_scope="read")
    screen.shown_once("device-key")
    screen.expect(screen.row(area, "new-phone"), "Read only")
    screen.row(area, "old-laptop").get_by_role("button", name="Revoke").click()
    screen.dialog("Revoke")
    screen.expect(screen.row(area, "old-laptop"), "Revoked")
    screen.section(area).get_by_role("button", name="Connect a new device").click()
    screen.dialog("Create", device_name="office-pc")
    screen.expect(screen.section("#server-form-error"), "already exists")
    screen.dialog("Cancel")
    screen.shot("tokens")
    screen.section(area).locator("[data-store]").select_option("website")
    screen.expect(screen.section(area), "No device is connected to this store yet.")
    screen.section(area).locator("[data-store]").select_option("personal")
    screen.expect(screen.section(area), "office-pc")
    screen.ok("C  another store, a new device (key shown once), a refused name, revoke")


def check_members(screen):
    area = "#server-members"
    members = screen.section(area)
    assert screen.row(area, "owner").get_by_role("button", name="End").count() == 0, "the owner can be ended"
    members.get_by_role("button", name="Add member").click()
    screen.dialog("Create", member_handle="mina", member_name="Mina", member_contact="desk 4")
    screen.row(area, "mina").wait_for()
    screen.row(area, "mina").get_by_role("button", name="Edit").click()
    screen.dialog("Save", member_name="Mina K")
    screen.expect(screen.row(area, "mina"), "Mina K")
    screen.row(area, "mina").get_by_role("button", name="Keys").click()
    screen.expect(members, "Keys of Mina K")
    members.get_by_role("button", name="Issue key").click()
    screen.dialog("Create", key_store="website", key_name="mina-laptop", key_scope="read")
    issued = screen.shown_once("member-key")
    screen.row(area, "mina-laptop").wait_for()
    members.get_by_role("button", name="Link existing token").click()
    screen.page.locator("#link-token option", has_text="office-pc").wait_for(state="attached")
    screen.dialog("Link", link_token=screen.page.locator("#link-token option", has_text="office-pc").get_attribute("value"))
    screen.row(area, "office-pc").wait_for()
    assert screen.row(area, "office-pc").get_by_role("button", name="Show again").count() == 0, "a linked token offers to be shown"
    screen.shot("member-keys")
    show = screen.row(area, "mina-laptop").get_by_role("button", name="Show again")
    show.click()
    screen.dialog("Show again", admin_key="not-the-key")
    screen.expect(screen.section("#server-form-error"), "wrong")
    screen.dialog("Show again", admin_key=KEY)
    assert screen.shown_once("member-key-again", "closes by itself after 30 seconds") == issued, "another key was shown"
    screen.row(area, "mina-laptop").get_by_role("button", name="Revoke").click()
    screen.dialog("Revoke")
    screen.expect(screen.row(area, "mina-laptop"), "Revoked")
    screen.row(area, "mina").get_by_role("button", name="End").click()
    screen.expect(screen.section("#modal-body"), "revoke 1 key(s)")
    screen.shot("end-member")
    screen.dialog("End")
    screen.expect(screen.row(area, "mina"), "Ended")
    screen.expect(screen.row(area, "office-pc"), "Revoked")
    screen.shot("member-ended")
    screen.ok("D  add, edit, issue, link, show again (wrong key refused), revoke, end with every key revoked")


def check_teams(screen):
    area = "#server-teams"
    create = lambda: screen.section(area).get_by_role("button", name="Create team store").click()
    create()
    screen.dialog("Create", team_project="payments")
    screen.shown_once("team-account")
    screen.row(area, "payments").wait_for()
    create()
    screen.dialog("Create", team_project="halfway")
    screen.expect(screen.section("#modal-body"), "the service did not start")
    screen.shown_once("team-halfway", "only partly created")
    screen.row(area, "payments").get_by_role("button", name="Restart").click()
    screen.dialog("Restart")
    screen.expect(screen.section("#toast-root"), "Sent to the server")
    screen.row(area, "payments").get_by_role("button", name="Log").click()
    screen.expect(screen.section("#modal-body"), "team store payments restarted")
    screen.shot("team-log")
    screen.dialog("Close")
    screen.ok("E  team store: create (write account shown once, also when it stops half way), restart, log")


def main():
    from playwright.sync_api import sync_playwright

    parser = argparse.ArgumentParser()
    parser.add_argument("--exe", default="dist/gbrain-dock")
    parser.add_argument("--shots", default=".tmp/admin")
    parser.add_argument("--chromium", help="browser to use instead of Playwright's own")
    args = parser.parse_args()
    exe = str(Path(args.exe).resolve())
    shots = Path(args.shots)
    shots.mkdir(parents=True, exist_ok=True)
    env = {**os.environ, "GBRAIN_DOCK_HEADLESS": "1", "NO_PROXY": "127.0.0.1"}
    with tempfile.TemporaryDirectory() as home:
        cli = lambda *words, **options: subprocess.run([exe, *words, "--home", home], env=env, capture_output=True, text=True, **options)
        ui, management = free_port(), free_port()
        settings = (("language", "en"), ("port", free_port()), ("uiPort", ui), ("update.check", "false"), ("gbrain.autoUpdate", "false"))
        for key, value in settings:
            cli("config", "--set", f"{key}={value}", "--apply", check=True)
        requests = open(shots / "requests.log", "w+", encoding="utf-8")
        stand_in = subprocess.Popen(["bun", str(Path(__file__).with_name("fake-management-server.ts")), "--port", str(management), "--key", KEY], stdout=requests)
        server = subprocess.Popen([exe, "serve", "--home", home], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            wait_for_port(management, "the stand-in management server")
            wait_for_port(ui, "the management page")
            with sync_playwright() as pw:
                browser = pw.chromium.launch(executable_path=args.chromium)
                page = browser.new_page(viewport={"width": 1280, "height": 1800}, reduced_motion="reduce")
                # Intro cards of trial features would cover the screen
                page.goto(f"http://127.0.0.1:{ui}/#update")
                page.evaluate("""async () => {
                  const features = await import('/features.js');
                  await features.loadTrialFeatures();
                  for (const item of features.knownFeatures()) if (item.stage === 'trial' && !item.isSeen) await features.saveFeature(item.id);
                }""")
                menu = page.locator('.nav-item[data-view="server"]')
                assert not menu.is_visible(), "the Server menu shows without a management connection"
                address = f"http://127.0.0.1:{management}"
                refused = cli("admin", "connect", "--url", address, "--key-stdin", "--apply", input="wrong-key")
                assert refused.returncode != 0, "a wrong management key was accepted"
                cli("admin", "connect", "--url", address, "--key-stdin", "--apply", input=KEY, check=True)
                page.reload()
                menu.wait_for(state="visible")
                print("ok  the menu appears only with a management connection; a wrong key is refused", flush=True)
                menu.click()
                screen = Screen(page, shots)
                for check in (check_status, check_config, check_tokens, check_members, check_teams):
                    check(screen)
                screen.expect(screen.section("#server-logs"), "engine postgres connected")
                page.reload()
                screen.expect(screen.section("#server-logs"), "engine postgres connected")
                screen.expect(screen.section("#server-teams"), "payments")
                text = page.content()
                for hidden in (KEY, DATABASE_PASSWORD, *screen.secrets):
                    assert hidden not in text, "a key or password is still on the page"
                print("ok  the server log is shown; no management key, database password or new key stays on the page", flush=True)
                browser.close()
            written = "".join(file.read_text(encoding="utf-8", errors="replace") for file in Path(home, ".gbrain-dock").rglob("*.log"))
            for hidden in (KEY, DATABASE_PASSWORD, *screen.secrets):
                assert hidden not in written, "a key or password is in the app's log"
            requests.seek(0)
            print(f"ok  nothing of it in the app's logs; the stand-in answered {sum(' /gbrain/' in line for line in requests)} requests")
        finally:
            for process in (server, stand_in):
                process.kill()
                process.wait()


if __name__ == "__main__":
    main()
