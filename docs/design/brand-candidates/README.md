# Logo (#79) and art style (#66) candidates

Open `index.html` in a browser (one self-contained file). Logo B (Port G) is in use. The art styles are proposals.

- Logo: vector files in `logo/` (32 px grid, app tile and one-color tray versions), drawn by hand as SVG.
- Art 1–3: `art/`, generated with Codex image generation through `pro-image`; `*-dark.webp` is recolored from the same drawing.
- After the art pick: write `docs/image-harness` from the chosen style.

## Art 4–6

These are proposals only. The owner chooses the style before the illustration guide or app changes.
Each style includes the same two scenes at 640 × 480 px, intended for a 320 × 240 px display.
Both themes use the same geometry. The accent changes from #ee1459 to #ff4d84 and ink reverses for dark backgrounds.
The illustrations are original flat vector compositions rendered as transparent, lossless WebP.

| Style | Approach | Trade-off |
| --- | --- | --- |
| 4 · Plot | Axonometric tray with dashed registration lines | Precise placement, finer detail at small sizes |
| 5 · Print | Halftone offsets, folded corners and a wide tray | Strong silhouette and key contrast, more visual weight |
| 6 · Byte | Stepped outlines on a 64 × 48 grid | Readable at small sizes, deliberately retro |

At phone size the dotted path in 1 nearly disappears. The ink interior of 2 blends into dark backgrounds.
The helper in 3 changes proportions between scenes. Style 5 keeps the key and tray easy to distinguish
on both backgrounds and repeats Port G’s pink and white shapes without a character.

## Prompts for styles 1–3

### a-line-empty

```
Use case: spot illustration for an empty state inside a desktop admin console (GBrain Dock, a personal knowledge store app). Displayed at about 320x240 px. Palette only: near-black ink #111111, white #ffffff, light gray #e8e8e8, one accent pink #ee1459. Strictly flat 2D. Transparent background. Centered composition with generous margin, one clear focal point, readable at small size. No text, no letters, no logos, no UI mockup, no 3D, no clay, no plasticine, no glossy shading, no gradients, no drop shadows, no photorealism.
Style: monoline editorial line drawing. Uniform rounded 2.5px-looking dark ink outlines, white fills inside objects, exactly one pink accent element, lots of air. No characters, no faces, no people: objects only.
Subject: the knowledge store is still empty: an open shallow tray (a dock) with one blank page card floating down into it.
```

### a-line-invite

```
Use case: spot illustration for an empty state inside a desktop admin console (GBrain Dock, a personal knowledge store app). Displayed at about 320x240 px. Palette only: near-black ink #111111, white #ffffff, light gray #e8e8e8, one accent pink #ee1459. Strictly flat 2D. Transparent background. Centered composition with generous margin, one clear focal point, readable at small size. No text, no letters, no logos, no UI mockup, no 3D, no clay, no plasticine, no glossy shading, no gradients, no drop shadows, no photorealism.
Style: monoline editorial line drawing. Uniform rounded 2.5px-looking dark ink outlines, white fills inside objects, exactly one pink accent element, lots of air. No characters, no faces, no people: objects only.
Subject: joining a team store: an open envelope releasing a small key card toward a tray (dock) that already holds two page cards.
```

### b-shape-empty

```
Use case: spot illustration for an empty state inside a desktop admin console (GBrain Dock, a personal knowledge store app). Displayed at about 320x240 px. Palette only: near-black ink #111111, white #ffffff, light gray #e8e8e8, one accent pink #ee1459. Strictly flat 2D. Transparent background. Centered composition with generous margin, one clear focal point, readable at small size. No text, no letters, no logos, no UI mockup, no 3D, no clay, no plasticine, no glossy shading, no gradients, no drop shadows, no photorealism.
Style: bold flat geometric composition built from circles, pills, rounded rectangles and half-circles, solid fills with no outlines, a thin white keyline where shapes overlap, pink as the hero color with ink and light gray. Playful but calm, poster-like. No characters, no faces, no people.
Subject: the knowledge store is still empty: an open shallow tray (a dock) with one blank page card floating down into it.
The page card MUST be a light gray #e8e8e8 solid fill with a small pink corner fold, never white, so it stays visible on a white page. The tray is a solid pink front with a near-black ink interior.
```

### b-shape-invite

```
Use case: spot illustration for an empty state inside a desktop admin console (GBrain Dock, a personal knowledge store app). Displayed at about 320x240 px. Palette only: near-black ink #111111, white #ffffff, light gray #e8e8e8, one accent pink #ee1459. Strictly flat 2D. Transparent background. Centered composition with generous margin, one clear focal point, readable at small size. No text, no letters, no logos, no UI mockup, no 3D, no clay, no plasticine, no glossy shading, no gradients, no drop shadows, no photorealism.
Style: bold flat geometric composition built from circles, pills, rounded rectangles and half-circles, solid fills with no outlines, a thin white keyline where shapes overlap, pink as the hero color with ink and light gray. Playful but calm, poster-like. No characters, no faces, no people.
Subject: joining a team store: an open envelope releasing a small key card toward a tray (dock) that already holds two page cards.
The tray MUST be clearly drawn and large: a solid pink front with a near-black ink interior, the two page cards standing inside it. No element may rely on a white background to be visible; the envelope, key card and tray all need pink or ink fills around their edges.
```

### c-mascot-empty

```
Use case: spot illustration for an empty state inside a desktop admin console (GBrain Dock, a personal knowledge store app). Displayed at about 320x240 px. Palette only: near-black ink #111111, white #ffffff, light gray #e8e8e8, one accent pink #ee1459. Strictly flat 2D. Transparent background. Centered composition with generous margin, one clear focal point, readable at small size. No text, no letters, no logos, no UI mockup, no 3D, no clay, no plasticine, no glossy shading, no gradients, no drop shadows, no photorealism.
Style: flat vector mascot illustration. One original tiny mascot: a simple pink round-topped pill-shaped buoy creature with two small ink dot eyes and short line arms, no mouth, no ears, not resembling any existing character. Flat fills, thick rounded ink details, same creature proportions every time.
Subject: the knowledge store is still empty: an open shallow tray (a dock) with one blank page card floating down into it. The mascot stands beside the tray and helps.
```

### c-mascot-invite

```
Use case: spot illustration for an empty state inside a desktop admin console (GBrain Dock, a personal knowledge store app). Displayed at about 320x240 px. Palette only: near-black ink #111111, white #ffffff, light gray #e8e8e8, one accent pink #ee1459. Strictly flat 2D. Transparent background. Centered composition with generous margin, one clear focal point, readable at small size. No text, no letters, no logos, no UI mockup, no 3D, no clay, no plasticine, no glossy shading, no gradients, no drop shadows, no photorealism.
Style: flat vector mascot illustration. One original tiny mascot: a simple pink round-topped pill-shaped buoy creature with two small ink dot eyes and short line arms, no mouth, no ears, not resembling any existing character. Flat fills, thick rounded ink details, same creature proportions every time.
Subject: joining a team store: an open envelope releasing a small key card toward a tray (dock) that already holds two page cards. The mascot stands beside the tray and helps.
```
