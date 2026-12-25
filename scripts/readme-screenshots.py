"""README pictures from the mock UI: bun run shots:readme (needs Playwright Chromium and Pillow)."""
import io
import re
import subprocess
from contextlib import contextmanager
from pathlib import Path

OUT = Path("docs/images")
# One row per picture: file name > view, language, theme
VIEW_SHOTS = [
    ("dashboard.png", "dashboard", "en", "light"),
    ("dashboard-dark.png", "dashboard", "en", "dark"),
    ("dashboard-ko.png", "dashboard", "ko", "light"),
    ("dashboard-zh-CN.png", "dashboard", "zh-CN", "light"),
    ("brains.png", "brains", "en", "light"),
    ("folders.png", "folders", "en", "light"),
    ("harnesses.png", "harnesses", "en", "light"),
    ("settings.png", "settings", "en", "light"),
]
VIEW_SIZE = {"width": 1280, "height": 860}
FIRST_RUN_SIZE = {"width": 1000, "height": 760}
FIRST_RUN_SLIDES = 3
FRAME_MILLISECONDS = 2200


@contextmanager
def mock_ui(flag):
    """Mock UI server on a free port; yields its address."""
    # Version defined as the build does, so no development number shows in the pictures
    version = re.search(r'^version: *"([^"]+)"', Path("version.yml").read_text(), re.M).group(1)
    command = ["bun", "--define", f'GBRAIN_DOCK_BUILD_VERSION="{version}"', "src/ui/server.ts", "--mock", flag, "--port", "0"]
    with subprocess.Popen(command, stdout=subprocess.PIPE, text=True) as server:
        try:
            yield server.stdout.readline().split()[-1].rstrip("/")
        finally:
            server.terminate()


def settle(page):
    """Waits for the view, its fonts and two painted frames."""
    page.wait_for_function("() => document.querySelector('#content')?.innerText.trim().length > 0")
    page.evaluate("async () => {await document.fonts.ready; await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))}")
    page.wait_for_load_state("networkidle")


def set_language(page, language):
    page.evaluate("""async language => (await import('/core.js')).apiFetch('/api/settings',
      {method:'POST',body:JSON.stringify({language})})""", language)


def take_view_shots(page, base):
    page.goto(base + "/#settings")
    page.wait_for_selector("#theme-mode", state="attached")
    # Marks new-feature cards as seen (mock only) so they do not cover the picture
    page.evaluate("""async () => {
      const features = await import('/features.js');
      await features.loadTrialFeatures();
      for (const item of features.knownFeatures()) if (item.stage === 'trial' && !item.isSeen) await features.saveFeature(item.id);
    }""")
    for name, view, language, theme in VIEW_SHOTS:
        set_language(page, language)
        page.evaluate("theme => localStorage.setItem('gbrain-dock-theme', theme)", theme)
        page.goto(f"{base}/?shot={name}#{view}")
        settle(page)
        page.screenshot(path=OUT / name, animations="disabled")
        print(name)


def take_first_run_shots(page, base):
    """first-run.gif (the three slides, then the choice) and onboarding.png (the choice)."""
    from PIL import Image

    def frame():
        settle(page)
        return Image.open(io.BytesIO(page.screenshot(animations="disabled"))).convert("RGB")

    page.goto(base + "/#guide")
    page.wait_for_selector("[data-next]")
    set_language(page, "en")
    page.goto(base + "/?shot=first-run#guide")
    frames = []
    for index in range(FIRST_RUN_SLIDES):
        page.wait_for_selector("[data-next]")
        frames.append(frame())
        page.click("[data-next]")
    page.wait_for_selector(".guide-mode")
    choice = frame()
    choice.save(OUT / "onboarding.png", optimize=True)
    frames.append(choice)
    frames[0].save(OUT / "first-run.gif", save_all=True, append_images=frames[1:], duration=FRAME_MILLISECONDS, loop=0, optimize=True)
    print("onboarding.png\nfirst-run.gif")


def main():
    from playwright.sync_api import sync_playwright
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        for flag, size, take in [("--healthy", VIEW_SIZE, take_view_shots), ("--first-run", FIRST_RUN_SIZE, take_first_run_shots)]:
            with mock_ui(flag) as base:
                page = browser.new_page(viewport=size)
                page.emulate_media(reduced_motion="reduce")
                take(page, base)
                page.close()
        browser.close()


if __name__ == "__main__":
    main()
