#!/usr/bin/env python3
"""Draws the Print-style illustrations (assets/ui/art, light and dark) from shared parts. Usage: python3 scripts/generate-art.py"""

from pathlib import Path

ART_FOLDER = Path(__file__).resolve().parent.parent / "assets" / "ui" / "art"
# line: keyline, paper: sheet fill, shade: second sheet, accent: brand pink, inside: tray interior
THEMES = {
    "": {"line": "#111111", "paper": "#ffffff", "shade": "#e8e8e8", "accent": "#ee1459", "inside": "#111111"},
    "-dark": {"line": "#f4f4f6", "paper": "#161619", "shade": "#3a3a40", "accent": "#ff4d84", "inside": "#f4f4f6"},
}
SHEET = "M-44-60H20L44-36V60H-44Z"


def halftone(c, x, y, columns, rows):
    """Print offset: a small dot screen under an object."""
    dots = "".join(
        f"M{x + column * 7 + (row % 2) * 3.5:g} {y + row * 6}h0"
        for row in range(rows) for column in range(columns)
    )
    return f'<path d="{dots}" stroke="{c["line"]}" stroke-width="2.6" opacity=".55"/>'


def sheet(c, x, y, angle=0, scale=1.0, fill=None, lines=False):
    """A page with a folded pink corner, centred on (x, y)."""
    text = f'<path d="M-24-12H16M-24 6H8" stroke="{c["accent"]}" stroke-width="7"/>' if lines else ""
    return (
        f'<g transform="translate({x} {y}) rotate({angle}) scale({scale})">'
        f'<path d="{SHEET}" fill="{fill or c["paper"]}" stroke="{c["line"]}" stroke-width="{4 / scale:.2f}"/>'
        f'<path d="M20-60V-36H44Z" fill="{c["accent"]}" stroke="{c["line"]}" stroke-width="{4 / scale:.2f}"/>{text}</g>'
    )


def tray_back(c):
    return f'<path d="M66 146H274L292 176H48Z" fill="{c["inside"]}" stroke="{c["line"]}" stroke-width="4"/>'


def tray_front(c):
    """The wide pink front of the tray, with the notch and its dot screen."""
    return (
        halftone(c, 86, 224, 30, 3)
        + f'<path d="M46 168H136C140 194 200 194 204 168H294L282 216H58Z" fill="{c["accent"]}" stroke="{c["line"]}" stroke-width="4"/>'
    )


def sparks(c, path):
    return f'<path d="{path}" stroke="{c["accent"]}" stroke-width="7"/>'


def badge(c, x, y, mark):
    return (
        f'<circle cx="{x}" cy="{y}" r="30" fill="{c["accent"]}" stroke="{c["line"]}" stroke-width="4"/>'
        f'<path transform="translate({x} {y})" d="{mark}" stroke="#ffffff" stroke-width="8" fill="none"/>'
    )


def magnifier(c, x, y):
    return (
        f'<path d="M{x + 24} {y + 24}l30 30" stroke="{c["line"]}" stroke-width="18"/>'
        f'<path d="M{x + 24} {y + 24}l30 30" stroke="{c["accent"]}" stroke-width="10"/>'
        f'<circle cx="{x}" cy="{y}" r="34" fill="{c["paper"]}" stroke="{c["line"]}" stroke-width="5"/>'
        f'<circle cx="{x}" cy="{y}" r="22" fill="none" stroke="{c["accent"]}" stroke-width="7"/>'
    )


def envelope(c, x, y, angle=0, scale=1.0):
    return (
        f'<g transform="translate({x} {y}) rotate({angle}) scale({scale})" stroke="{c["line"]}" stroke-width="{4 / scale:.2f}">'
        f'<path d="M-52-34H52V34H-52Z" fill="{c["accent"]}"/><path d="M-52-34L0 6L52-34" fill="none"/></g>'
    )


def key_card(c, x, y, angle=0):
    return (
        f'<g transform="translate({x} {y}) rotate({angle})">'
        f'<path d="M-40-26H40V26H-40Z" fill="{c["accent"]}" stroke="{c["line"]}" stroke-width="4"/>'
        '<circle cx="-16" cy="0" r="9" fill="none" stroke="#ffffff" stroke-width="6"/>'
        '<path d="M-7 0H22M13 0v10M22 0v8" fill="none" stroke="#ffffff" stroke-width="6"/></g>'
    )


def scene(c, *between):
    """Objects standing in the tray: back, objects, front."""
    return tray_back(c) + "".join(between) + tray_front(c)


PICTURES = {
    "welcome": lambda c: scene(c, sheet(c, 112, 132, -15, 0.9, c["shade"]), sheet(c, 226, 134, 14, 0.9, c["shade"]), sheet(c, 170, 100, -4, 1, lines=True))
    + sparks(c, "M52 82h22M63 71v22M268 58h22M279 47v22"),
    "done": lambda c: scene(c, sheet(c, 132, 128, -10, 0.9, c["shade"]), sheet(c, 184, 122, 5, 0.95, lines=True)) + badge(c, 262, 78, "M-13 0l9 10 17-19"),
    "failed": lambda c: scene(c, sheet(c, 160, 116, -7)) + f'<path d="M262 96a30 30 0 1 0-36-36M224 40l2 22 21-4" fill="none" stroke="{c["accent"]}" stroke-width="9"/>',
    "empty-store": lambda c: scene(c, sheet(c, 170, 84, -13)) + sparks(c, "M82 66l20 10M78 104l22 3M240 112l20-9M244 138h22"),
    "nothing-found": lambda c: scene(c, sheet(c, 132, 132, -9, 0.9, c["shade"])) + magnifier(c, 208, 88),
    "scanning": lambda c: scene(c, sheet(c, 112, 132, -15, 0.85, c["shade"]), sheet(c, 224, 132, 15, 0.85, c["shade"]), sheet(c, 164, 112, 0, 0.95)) + magnifier(c, 186, 120),
    "no-team": lambda c: scene(c, envelope(c, 170, 128, -8, 1.15)) + sparks(c, "M170 34v24M122 48l10 20M218 48l-10 20"),
    "mode-solo": lambda c: scene(c, sheet(c, 170, 108, 0, 1.15, lines=True)),
    "mode-join-team": lambda c: scene(c, sheet(c, 218, 122, 9, 0.95, c["shade"]), envelope(c, 100, 84, -16), key_card(c, 170, 122, 22)) + sparks(c, "M118 24l4 22M152 26l-8 20"),
    "mode-team-host": lambda c: scene(c, sheet(c, 104, 130, -12, 0.85, c["shade"]), sheet(c, 236, 130, 12, 0.85, c["shade"]), sheet(c, 170, 106, 0, 1)) + badge(c, 260, 62, "M-14 0h28M0-14v28"),
}


def importing(c):
    """Three top-level groups: the screen animates the second one (CSS .fs-travel-sheet) along the dotted path."""
    return (
        f"<g>{tray_back(c)}</g>"
        f'<g transform="translate(170 40) scale(.52)"><path d="{SHEET}" fill="{c["accent"]}" stroke="{c["line"]}" stroke-width="8"/></g>'
        f'<g><path d="M70 74Q128 6 210 56Q232 74 214 130" fill="none" stroke="{c["accent"]}" stroke-width="7" stroke-dasharray="1 15"/>'
        f"{sheet(c, 60, 86, -24, 0.55)}{sheet(c, 222, 130, 18, 0.8)}{tray_front(c)}</g>"
    )


def svg(body, view_box):
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="340" height="260" viewBox="{view_box}" fill="none" '
        f'stroke-linecap="round" stroke-linejoin="round">{body}</svg>\n'
    )


def main():
    for suffix, colors in THEMES.items():
        for name, draw in PICTURES.items():
            (ART_FOLDER / f"{name}{suffix}.svg").write_text(svg(draw(colors), "0 0 340 260"), encoding="utf-8")
        # the travel keyframes in first-setup.css use this view box
        (ART_FOLDER / f"importing{suffix}.svg").write_text(svg(importing(colors), "-10 -10 340 260"), encoding="utf-8")


if __name__ == "__main__":
    main()
