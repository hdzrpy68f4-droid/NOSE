# Redesign drafts, 2026-12-30

Three directions for a new NOSE look, to choose from. **Not the site**: no live page links here, and `build.sh` does not publish this folder. Not meant to be merged as it stands.

Every jar is a real report from `test/fixtures`, read by NOSE's parser (`shared/jars.js`), scored by a copy of `js/match-math`. The camera is off in all three, and the 21+ gate is left out.

| Draft | Direction | Where it departs from DESIGN.md |
|---|---|---|
| `v1` Two jars | White gallery. Two glass jars, each filled with a slow surface colored from its report (Paper Shaders; still on phones and for reduced motion). | White ground; Unbounded and Figtree; the shader replaces the equalizer as the one moving thing; radii past 3px, and pill buttons. |
| `v2` Shelf tags | Phone first. Tap jars you liked and the shelf re-sorts, each result a shop tag on a black rail. | Yellow ground, a color outside the six; Archivo; cards; no equalizer motion. |
| `v3` What's in it | The six aroma photographs, each as large as its share of the report. | Wine ground; Young Serif and Karla; photographs in place of the equalizer. |

The six family colors, the copy rules and the match bands are unchanged in all three.

Made with Anthropic's `frontend-design` skill and Impeccable 4.13.22. Stitch and Nano Banana 2 need a Google sign-in and were not used.
Third party: `shared/paper-mesh.js` is @paper-design/shaders 0.0.84 (Apache-2.0); the fonts are SIL OFL 1.1.
