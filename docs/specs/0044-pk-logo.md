# 0044. The pk logo: a lowercase geometric `pk` mark

**Date**: 2026-12-09
**Status**: Accepted
**Amends**: [0041](0041-black-hole-hero.md) (the wordmark under the black hole and the small region fallback), [0003](0003-terminal-ui-foundation/index.md) (the header brand and the `wordmark` glyph)

## Summary

The old `◢◣ PK` wordmark read as an upward pointer. pk's logo is now a lowercase, bold, geometric `pk` (the user's reference image): a solid round-topped `p` whose descender is cut on a slant down to the left, and a `k` with a tall stem, an arm rising to the right and a leg falling to the right.

## Design

- `packages/tui/src/logo.ts` keeps the mark as vector shapes (circles, rectangles, polygons) in a 660 by 540 box. `logoRows(cols, rows)` draws it with quadrant block glyphs (`▘▝▀▖▌▞▛▗▚▐▜▄▙▟█`): each cell is 2 by 2 pixels, and a pixel is filled when most of 3 by 3 points sampled in it fall inside the shapes. Pure, so it is unit tested and draws at any size.
- **Hero**: the logo, 14 columns by 6 rows in `accent`, sits right under the black hole (replacing the `◢◣ PK` line; the hole's own last rows are blank, so no margin). The hero is then 25 rows tall, which still fits the 25 row minimum.
- **Small region** (under 25 rows or 48 columns): only the logo and the tips, replacing the ASCIIFont `PK`.
- **ASCII mode**: a six line printable ASCII art lowercase `pk`, since the logo uses block glyphs.
- **Header**: one row cannot hold the drawing, so the brand is a bold `pk`. The `wordmark` glyph is removed.

## Acceptance criteria

- AC-1: `logoRows` returns exactly `rows` lines, none wider than `cols` cells, using only quadrant block glyphs and spaces; at 24 by 10 the `p`'s descender reaches the last row and the `k`'s stem reaches the first.
- AC-2: The hero at 100 by 40 shows the block logo and no `◢◣`; the header starts with `pk`.
- AC-3: ASCII mode shows the ASCII art `pk` and stays printable ASCII.
