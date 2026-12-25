# Illustration style: Print (#66)

Chosen 2026-12-25 from the candidates in `docs/design/brand-candidates`. Reference drawings: `refs/`.

## Where the drawings come from

`scripts/generate-art.py` draws every scene in `assets/ui/art` (light and dark) as SVG from shared parts.
Change the parts or add a scene there and run it; do not edit the generated files by hand.
Row and tool icons in the same folder are line icons and are not generated.

## Rules

- Wide pink tray with a notch, a dot screen under it (print offset), pages with a folded pink corner.
- Flat fills, one keyline, no gradients, shadows, characters or text.
- Light: keyline `#111111`, accent `#ee1459`. Dark: keyline `#f4f4f6`, accent `#ff4d84`. Same geometry in both.
- A drawing is shown only where the screen has nothing else to show (empty, first choice, done).
- Motion is one short pop (0.6 s), off with reduced motion.
