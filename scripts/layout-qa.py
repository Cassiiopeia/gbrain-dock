"""Run with bun run qa:layout after installing Playwright Chromium and Pillow."""
import json
import subprocess
from pathlib import Path


def inspect_views(page, base, out):
    from PIL import Image, ImageDraw
    from io import BytesIO
    views = "dashboard onboarding harnesses folders logs sessions memory brains server update settings feedback guide first-setup existing-gbrain".split()
    out.mkdir(parents=True, exist_ok=True)
    rows = ["|View|Language|Theme|Size|Result|", "|---|---|---|---|---|"]
    page.emulate_media(reduced_motion="reduce")
    page.goto(base + "/#settings")
    # 최초 소개 카드는 정상적인 오버레이이므로 가상 환경에서만 이미 읽은 상태로 만든다.
    page.evaluate("""async () => {
      const features = await import('/features.js');
      await features.loadTrialFeatures();
      for (const item of features.knownFeatures()) {
        if (item.stage === 'trial' && !item.isSeen) await features.saveFeature(item.id);
      }
    }""")
    # The language list comes from the same file the app reads
    for lang in json.loads(Path("src/language-names.json").read_text(encoding="utf-8")):
        page.evaluate("""async lang => (await import('/core.js')).apiFetch('/api/settings',
          {method:'POST',body:JSON.stringify({language:lang})})""", lang)
        for mode in ["light", "dark"]:
            page.evaluate("mode => localStorage.setItem('gbrain-dock-theme',mode)", mode)
            for width, height in [(760,540), (1366,768), (1920,1080), (390,844), (277,600), (225,600)]:
                page.set_viewport_size(dict(width=width, height=height))
                sheet = Image.new("RGB", (1200, 5*360), "#ddd")
                draw = ImageDraw.Draw(sheet)
                page.goto(f"{base}/?qa={lang}-{mode}-{width}#settings")
                page.wait_for_selector("#theme-mode",state="attached")
                # Widths that stand for a 360px window at 1.3x and 1.6x text: settings only
                for i, view in enumerate(views if width >= 360 else ["settings"]):
                    # 첫 실행 리디렉션이 검사할 화면을 덮지 않도록 앱의 탐색을 기다린다.
                    page.evaluate("async view => (await import('/core.js')).navigateTo(view)",view)
                    page.evaluate("window.scrollTo(0,0)")
                    page.wait_for_function("""() => document.querySelector('#content')?.innerText.trim().length > 0""", timeout=5000)
                    page.evaluate("async () => {await document.fonts.ready; await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))}")
                    problems = page.evaluate("""([lang,mode,view]) => {
                      const errors = new Set(), html = document.documentElement;
                      if (window.__GBRAIN_DOCK_I18N__.lang !== lang || html.dataset.theme !== mode || location.hash !== '#'+view) errors.add('wrong state');
                      if (html.scrollWidth > innerWidth+1) errors.add('horizontal scroll');
                      for (const el of document.querySelectorAll('#content :is(button,label,h1,h2,h3,p,select,input,.card,.set-row,.pill)')) {
                        const b = el.getBoundingClientRect(), name = el.id || el.classList[0] || el.tagName;
                        if (!el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}) || !b.width || !b.height || b.bottom < 0 || b.top >= innerHeight) continue;
                        if (b.left < -1 || b.right > innerWidth+1) errors.add('outside '+name);
                        if (!el.matches('input,select') && el.scrollWidth > el.clientWidth+2 && el.clientWidth && getComputedStyle(el).textOverflow !== 'ellipsis') errors.add('overflow '+name);
                        const x=b.x+b.width/2,y=b.y+b.height/2;
                        if (el.matches('button,select,input') && b.top>=0 && b.bottom<=innerHeight && y<innerHeight && y>0 && !el.disabled && getComputedStyle(el).pointerEvents !== 'none') {
                          const top=document.elementFromPoint(x,y);
                          if (top && !el.contains(top) && !top.contains(el) && !top.closest('label')?.contains(el)) errors.add('covered '+name+' by '+(top.id || top.classList[0] || top.tagName));
                        }
                      }
                      // Squeezed column, letters stacked: text narrower than 34px (titles 64px) and taller than 48px
                      for (const el of document.querySelectorAll('#content :is(td,span,div)')) {
                        const box = el.getBoundingClientRect();
                        const own = [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent.trim()).join('');
                        if (own.length >= 4 && box.width > 1 && box.width < (el.matches('.card-title,.set-name') ? 64 : 34) && box.height > 48 && el.checkVisibility({checkVisibilityCSS:true})) errors.add('squeezed '+(el.id || el.classList[0] || el.tagName));
                      }
                      return [...errors];
                    }""", [lang,mode,view])
                    key = f"{lang}-{mode}-{width}"
                    shot = page.screenshot(type="png", animations="disabled")
                    image = Image.open(BytesIO(shot)).convert("RGB")
                    image.save(out / f"{key}-{view}.jpg",quality=78)
                    image.thumbnail((394,332))
                    x,y = i%3*400, i//3*360
                    sheet.paste(image,(x,y+20))
                    draw.text((x+4,y+2), view, fill="red" if problems else "black")
                    rows.append(f"|{view}|{lang}|{mode}|{width}x{height}|{', '.join(problems) or 'PASS'}|")
                sheet.save(out / f"{key}.jpg")
                (out / "results.md").write_text("\n".join(rows)+"\n")
    return sum(not row.endswith("PASS|") for row in rows[2:])


def main():
    from playwright.sync_api import sync_playwright
    with subprocess.Popen(["bun","src/ui/server.ts","--mock","--port","0"], stdout=subprocess.PIPE, text=True) as server:
        try:
            url = server.stdout.readline().split()[-1].rstrip("/")
            with sync_playwright() as pw:
                browser = pw.chromium.launch()
                failures = inspect_views(browser.new_page(), url, Path(".tmp/layout"))
                browser.close()
                return int(failures > 0)
        finally:
            server.terminate()


if "page" in globals():
    result = inspect_views(page, page.evaluate("location.origin"), Path(OUTPUT))
elif __name__ == "__main__":
    raise SystemExit(main())
