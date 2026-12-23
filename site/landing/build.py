"""소개 페이지 생성: content.<lang>.json 마다 한 장, 스타일·폰트·로고 복사

Usage: python3 site/landing/build.py <output folder>
"""
import html
import json
import shutil
import sys
from pathlib import Path

SITE = Path(__file__).resolve().parent
# 로고 원본: 앱(assets/ui/logo.svg)과 같은 파일, 여기서는 사본을 두지 않음
LOGO = SITE.parent / "public" / "logo.svg"
REPO = "https://github.com/Cassiiopeia/gbrain-dock"
LATEST = f"{REPO}/releases/latest"
# 앱이 실제로 찾아 연결하는 도구 (README의 AI tools 줄과 같음)
TOOLS = ("Claude Code", "Codex", "Cursor", "omp", "pi")
LOGO_IMAGE = '<img src="img/logo.svg" width="36" height="36" alt="">'


def download_buttons(c: dict) -> str:
    """다운로드 버튼: exe는 고정 주소, dmg는 파일 이름에 버전이 있어 스크립트가 주소를 채움 (못 채우면 최신 릴리스 페이지)"""
    d = c["download"]
    return (f'<div class="downloads"><a class="button" data-os="windows" href="{LATEST}/download/gbrain-dock.exe">{d["windows"]}</a>'
            f'<a class="button" data-os="mac" data-dmg="arm64" href="{LATEST}">{d["mac"]}</a></div>'
            f'<p class="fine">{d["note"]} <a data-dmg="x64" href="{LATEST}">{d["intel"]}</a></p>')


def app_window(c: dict) -> str:
    """첫 화면 그림: 앱의 AI 도구 연결 화면"""
    a = c["app"]
    menu = "".join(f'<li{" class=on" if i == a["menu_on"] else ""}>{name}</li>' for i, name in enumerate(a["menu"]))
    rows = "".join(f'<li style="--i:{i}"><b>{name}</b><span class="connected">{a["connected"]}</span><i class="toggle"></i></li>'
                   for i, name in enumerate(TOOLS))
    return (f'<figure class="app" role="img" aria-label="{html.escape(a["label"])}"><div class="side"><p>{LOGO_IMAGE}GBrain-Dock</p><ul>{menu}</ul></div>'
            f'<div class="screen"><p class="title">{a["title"]}<span class="connected">{a["running"]}</span></p><ul>{rows}</ul></div></figure>')


def install_steps(c: dict) -> str:
    steps = []
    for step in c["install"]["steps"]:
        say = step.get("say")
        copy = (f'<div class="say"><q>{say}</q><button type="button" data-copy="{html.escape(say)}">{c["copy"]}</button></div>' if say else "")
        steps.append(f'<li><h3>{step["h"]}</h3><p>{step["p"]}</p>{copy}</li>')
    return "".join(steps)


def render(c: dict) -> str:
    h, i, f, q = c["hero"], c["install"], c["features"], c["faq"]
    alternates = "".join(f'<link rel="alternate" hreflang="{a["lang"]}" href="{a["href"]}">' for a in c["alternates"])
    nav = "".join(f'<a href="{href}">{label}</a>' for label, href in c["nav"])
    languages = "".join(f'<a href="{o["href"]}" hreflang="{o["lang"]}" lang="{o["lang"]}">{o["name"]}</a>' for o in c["others"])
    cards = "".join(f'<article><h3>{it["h"]}</h3><p>{it["p"]}</p></article>' for it in f["items"])
    faq = "".join(f'<details><summary>{it["q"]}</summary><p>{it["a"]}</p></details>' for it in q["items"])
    links = "".join(f'<a href="{href}">{label}</a>' for label, href in c["links"])
    return f"""<!doctype html>
<html lang="{c['lang']}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{c['title']}</title>
<meta name="description" content="{html.escape(c['description'])}">
<meta property="og:type" content="website">
<meta property="og:title" content="{html.escape(c['title'])}">
<meta property="og:description" content="{html.escape(c['description'])}">
<meta property="og:image" content="https://cassiiopeia.github.io/gbrain-dock/social-preview.png">
{alternates}
<link rel="icon" href="img/logo.svg">
<link rel="preload" as="font" type="font/woff2" href="img/manrope-latin.woff2" crossorigin>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css">
<link rel="stylesheet" href="style.css">
</head>
<body id="top">
<a class="skip" href="#main">{c['skip']}</a>
<div class="dark">
  <header class="wrap">
    <a class="brand" href="#top">{LOGO_IMAGE}GBrain-Dock</a>
    <nav class="pages" aria-label="{c['nav_label']}">{nav}</nav>
    <nav aria-label="{c['links_label']}">{languages}<a class="github" href="{REPO}">GitHub</a></nav>
  </header>
  <main id="main" class="hero wrap">
    <div>
      <h1>{h['h1']}</h1>
      <p class="lead">{h['lead']}</p>
      {download_buttons(c)}
    </div>
    {app_window(c)}
  </main>
</div>
<section id="install" class="wrap">
  <h2>{i['title']}</h2>
  <ol>{install_steps(c)}</ol>
  <p class="fine">{i['more']}</p>
</section>
<section id="features" class="soft"><div class="wrap">
  <h2>{f['title']}</h2>
  <div class="cards">{cards}</div>
</div></section>
<section id="faq" class="wrap">
  <h2>{q['title']}</h2>
  <div>{faq}</div>
</section>
<footer class="dark"><div class="wrap">
  <h2>{c['last']}</h2>
  {download_buttons(c)}
  <p class="links">{links}</p>
  <small>{c['footnote']}</small>
</div></footer>
<p id="status" role="status" class="skip"></p>
<script>
  // 지금 쓰는 컴퓨터의 다운로드 버튼을 앞에 강조
  const visitorSystem = /Mac/.test(navigator.userAgent) ? 'mac' : 'windows';
  for (const button of document.querySelectorAll('[data-os]')) button.classList.toggle('main', button.dataset.os === visitorSystem);
  // 최신 dmg 주소 채우기
  fetch('https://api.github.com/repos/Cassiiopeia/gbrain-dock/releases/latest').then(r => r.json()).then(release => {{
    for (const link of document.querySelectorAll('[data-dmg]')) {{
      const file = release.assets.find(asset => asset.name.endsWith(`-${{link.dataset.dmg}}.dmg`));
      if (file) link.href = file.browser_download_url;
    }}
  }}).catch(() => {{}});
  for (const button of document.querySelectorAll('[data-copy]')) button.addEventListener('click', async () => {{
    let isCopied = true;
    try {{ await navigator.clipboard.writeText(button.dataset.copy); }} catch {{ isCopied = false; }}
    button.textContent = document.getElementById('status').textContent = isCopied ? {json.dumps(c['copied'], ensure_ascii=False)} : {json.dumps(c['copy_failed'], ensure_ascii=False)};
    setTimeout(() => button.textContent = {json.dumps(c['copy'], ensure_ascii=False)}, 2500);
  }});
</script>
</body>
</html>
"""


def build(output: Path) -> None:
    output = Path(output)
    output.mkdir(parents=True, exist_ok=True)
    for path in sorted(SITE.glob("content.*.json")):
        content = json.loads(path.read_text(encoding="utf-8"))
        with open(output / content["page"], "w", encoding="utf-8", newline="\n") as f:  # Python 3.9 호환
            f.write(render(content))
    shutil.copy2(SITE / "style.css", output)
    shutil.copytree(SITE / "img", output / "img", dirs_exist_ok=True)
    shutil.copy2(LOGO, output / "img")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    build(Path(sys.argv[1]))
