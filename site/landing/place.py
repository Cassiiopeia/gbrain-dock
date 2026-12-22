"""Write the landing pages into the VitePress build: English at /, Korean at /ko/, Chinese at /zh/.

Usage: python3 site/landing/place.py <VitePress dist folder>

build.py writes every page next to style.css and img/. The Korean and Chinese pages live one folder down,
so their links to style.css and img/ get a "../" in front. Their own links in content.*.json are already
written from /ko/ and /zh/.
"""
import shutil
import sys
import tempfile
from pathlib import Path

sys.dont_write_bytecode = True  # no __pycache__ next to the landing sources
sys.path.insert(0, str(Path(__file__).resolve().parent))
from build import build  # noqa: E402

PAGES = {"index.html": "index.html", "ko.html": "ko/index.html", "zh.html": "zh/index.html"}


def place(dist: Path) -> None:
    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp)
        build(out)
        for name, target in PAGES.items():
            page = (out / name).read_text(encoding="utf-8")
            if "/" in target:
                page = (page.replace('href="style.css"', 'href="../style.css"')
                        .replace('href="img/', 'href="../img/').replace('src="img/', 'src="../img/'))
            (dist / target).parent.mkdir(parents=True, exist_ok=True)
            with open(dist / target, "w", encoding="utf-8", newline="\n") as f:
                f.write(page)
        shutil.copy2(out / "style.css", dist)
        shutil.copytree(out / "img", dist / "img", dirs_exist_ok=True)


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    place(Path(sys.argv[1]))
