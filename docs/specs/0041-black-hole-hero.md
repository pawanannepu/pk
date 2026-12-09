# 0041. The hero is a black hole

**Date**: 2026-12-09
**Status**: Accepted
**Amends**: [0003](0003-terminal-ui-foundation/index.md) AC-16 (the hero's picture)

## Summary

The globe on the start screen is replaced by an animated black hole, drawn in Braille dots like before: a dark shadow edged by a thin photon ring, a thin accretion disk seen almost edge on crossing in front of it, and the far side of that disk lensed into a halo that arches over the top and under the bottom. It is an original rendering of the physics, not a copy of any film's images.

## Acceptance criteria

- **AC-1**: `holeFrame(phase, cols, rows)` in `packages/tui/src/blackhole.ts` is pure, returns `rows` rows of `cols` Braille cells and a layer per cell: `ring`, `hot`, `disk`, `halo`, `glow`, `star` or `none`. A blank cell is exactly a `none` cell.
- **AC-2**: The hero draws it at 44 by 15 cells, the disk tipped 9° toward you and the whole picture leaning 18° in the plane of the screen (`DISK_ROLL_DEG = -18`), so the disk runs from lower left to upper right. Colors: `ring` in `title`, `hot` in `text`, `disk` and `halo` in `amber`, `glow` in `textDim`, `star` in `line`.
- **AC-3**: The disk turns faster near the middle (angular speed falls as radius^-1.5) and is brighter on the side coming toward you. Stars twinkle a step every two frames. The phase grows by 6 each 125 ms frame and is never wrapped, since the disk's rings turn at different speeds.
- **AC-4**: As before (spec 0003): the hero stops animating 60 s after start, is gone with the first transcript item, and falls back to the `PK` wordmark under 25 rows or 48 columns, or in ASCII mode.

## Consequences

The Natural Earth land mask and the globe renderer are gone. The hero needs a wider region than the globe (48 columns instead of 40).
