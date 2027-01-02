---
name: NOSE
description: A lit instrument in a dark room. Near-black, one clean sans, and the equalizer.
colors:
  field: "#050708"
  deep: "#090D11"
  raised: "#10171D"
  rule: "#1D2A32"
  ink: "#F5F7FA"
  soft: "#A3ADB7"
  citrus-lit: "#FFD34E"
  earthy-lit: "#FF9B35"
  spice-lit: "#FF5C49"
  floral-lit: "#9B62FF"
  herbal-lit: "#00C9E8"
  pine-lit: "#00D69A"
typography:
  display: { fontFamily: "Geist, system-ui, sans-serif", fontWeight: 600, lineHeight: 0.94, letterSpacing: "-0.06em" }
  headline: { fontFamily: "Geist, system-ui, sans-serif", fontWeight: 600, lineHeight: 1.04, letterSpacing: "-0.045em" }
  body: { fontFamily: "Geist, system-ui, sans-serif", fontSize: "1.0625rem", fontWeight: 400, lineHeight: 1.55 }
rounded:
  control: "12px"
  card: "28px"
  button: "999px"
---

# NOSE design system

Chosen by the owner on 2026-12-30 from a written brief and a picture (the picture for its style only: the words and figures stay the site's own), replacing the forest field and light serif of 2026-11-16. Product truth lives in `PRODUCT.md`; where the two disagree about what NOSE may say, `PRODUCT.md` wins.

## Overview

A lit instrument in a dark room. The site shows a jar the way a mixing desk shows sound, and the desk (the equalizer) is the only bright thing on it. Everything around it is near-black, white type and space.

## Colors

- **Field `#050708`** is the page, **deep `#090D11`** a card, **raised `#10171D`** a panel or field inside one, **rule `#1D2A32`** hairlines. **Ink `#F5F7FA`** is text, **soft `#A3ADB7`** secondary text (7.9:1 or better on all three). The brief's muted `#697681` is under 4.5:1 on these, so no text takes it. A form field's border is soft, so the field can be found.
- **The six families, lit**: citrus yellow, earthy orange, spice red, floral purple, herbal cyan, pine green. `--<family>-lit` in `css/tokens`, and `LIT` in `js/aroma-bar` for canvases; `colour-tokens-test` holds them equal. On the site they are drawn in that order (`SPECTRUM`), so the desk runs yellow to green, each family's own colour over its label and fading into the next between them.
- A lit colour means its family. Two exceptions: **pine green** also marks a check (the COA card, the tick beside a close or related match, the sample tag), and the **soft glow** behind a section may mix them.
- **The older fills and inks** (`--citrus`, `--citrus-text` ...) are the dispensary widget's, for a light page, in the older family order. The site does not draw with them; changing them changes what stores get in the next release.
- **Fresh `#5FE08C`** marks the word Fresh beside a recent test date, and nothing else (the owner's call, 2026-12-23).

## Typography

**Geist** alone (SIL OFL 1.1, self-hosted in `css/fonts/`): 600 with tight tracking for headlines, 400 for text, 500 for controls. No capitals for labels, no label above a heading, no word picked out in a headline. Figures that change use tabular numerals. Nothing readable is under 13px. Fraunces and Hanken Grotesk stay in the folder because the widget fetches them there by hash.

## Layout

Phone first, at 390 wide. The container is `min(1240px, 100% - clamp(40px, 8vw, 112px))`; `/app` keeps its own 1160px and 40px, because the camera preview is sized by it. Sections are parted by space. Under 1000px two columns become one; the desk keeps its full width. Touch targets are 44px or more. A `<select>` needs a `height` for that: iOS Safari puts a smaller `min-height` of its own in place of the page's.

## Shapes and depth

Cards 28px, controls 12px, buttons and picks fully round. Depth comes from light: a lit segment glows, a card has a hairline and a faint sheen. No drop shadows, except under the phone.

## Components

- **The desk.** `createDesk(canvas, still, look)` in `js/aroma-bar` runs it: size, levels, motion. The widget passes no look and gets the plain one; the site's is `js/hero`'s, `NoseDesk.create(canvas, name, word)`, with two sets of numbers in `LOOKS`; `word` says how a figure reads, a share in whole percent unless the page prints another. Rounded segments, a brighter top segment, a halo, and one sweep of colour: each family's own over its label, fading into the next. Every desk leans (the ground climbs 4% to the right, the far end a tenth smaller) and stands on a matte mirror that starts at the columns' feet, its labels where it has faded to 4.5:1 or better: the opening screen's, and the rest in a `.desk-lean` box. Unlit segments show only on a desk that has not played yet, and on a picker with nothing picked. Give one 168px or more: much lower, and 30% and 40% light the same rows. A desk plays when it is scrolled to: unlit until half of it shows, its columns rise, swing and calm down, and within three seconds they stop at their true levels. It plays again each time it comes back on the screen, and waits behind the age question. It is painted anew when the page comes back to the screen, as a page is not told when the browser drops a canvas's picture. A tap puts each family's figure over its columns, on every desk of its section, and the next hides them; where the page prints figures under a desk, they are the same ones. "Show %" in the corner says so, and makes way for them. A picture of a desk has no tap. Still for reduced motion, the tap as before; paused off screen. The widget's drifts around its levels, as it did.
- **The loudness meter** (home). Forty columns, a tenth of a percent of total terpenes each: it reaches as far as the jar is loud, its colours shared out by family. The scale under it is 0 to 4%, as on the intensity guide. There is no decibel scale, no "average" and no named range.
- **The flower** (home). A photograph of a cured flower beside Cold Creek Kush (the owner, 2026-12-30), cut out and set on the desk's matte black floor with a little mist: `images/nug`, see-through, so the page shows round it. It is not that jar, and its caption says so ("Photo for illustration") and names the photographer. Pexels 6547532, by Terrance Barksdale, under the Pexels licence. `/images/*` is cached for a year: a new picture needs a new file name.
- **The picker.** The aroma keys as round picks over a ribbon with a strand to a family. A picked one glows, short of its neighbour. The picks are /app's starter picks, stored only on "See my match".
- **The phone** (home). Markup, not a picture: it shows the comparison above it, as the matcher would.
- **Family cards.** The photograph, darkened, with a short line of the family's light.
- **The family bar, budtender mode, starter picks, the vote and messages** work as before, in the new palette. The vote keeps its 👍 and 👎.
- **Buttons.** Primary: ink fill. Secondary: a faint border that turns ink. 48px, round, named for what happens, in sentence case.
- **The sharing card.** `images/og-card-2.jpg`, 1200 x 630, what the home page, `/app`, Learn, About, Methodology and Dispensaries show when shared: the mark, a headline, one line, and the opening desk showing Cold Creek Kush. The six aroma pages show their own photograph. A new card needs a new file name.
- **Header.** The six-bar mark, moving like a level meter, over a blurred field. `favicon.svg` and `apple-touch-icon.png` draw the same six bars. **Focus**: a 3px ink outline, offset 3px.

## Motion

The ribbon and the mark move on their own, and a desk plays for three seconds when it is scrolled to; nothing else does. A section settles as it is scrolled to, where the browser can tie it to scrolling, and is simply there where it can't. All of it stops for `prefers-reduced-motion`.

## Don'ts

- Don't invent proof, a scale or a product fact (`PRODUCT.md`, Evidence on Hand).
- Don't write a word about effects (`CLAUDE.md`).
- Don't use a lit colour for a button, or make a section colourful for its own sake.
