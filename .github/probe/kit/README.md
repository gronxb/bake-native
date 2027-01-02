# Pages for the review of #1755

Random and made pages, measured in Chromium and in `bake-core` before and after the change, each box beside Chromium.

## Start

Needs Node, `pnpm install`, Playwright's Chromium, Python 3 and Rust. The checkout must be clean; it ends at `<after>`.

    SEED=<number> bash run.sh <checkout> <before> <after> <out> [set...]
    SEED=<number> bash run.sh ~/repo 41f8b7b3e91c5a8b499c965c5107b3829e7f6c7b <commit of the change> ~/out

- Copy this folder out of the checkout first: `run.sh` changes the commit of the checkout.
- Without set names it runs all. `JOBS` (4) is the number of browsers at once. `CARGO_TARGET_DIR` works as usual.
- It prints for each set the values that were right and are wrong now (`lost`) and the other way (`up`).
  `<out>/lost.json` has each lost value with its page; the pages are in `<out>/sets/<set>.json`.

## Sets and the seeds that were used

Do not use these seeds again. One `SEED` goes to every generator; without it each takes its own, and makes the same pages as before.

| Set | Pages | Seed | What |
|---|---|---|---|
| gw | 6,720 | 20270102 | One grid as wide as its content, in every kind of room |
| ge, mg | 3,608 and 4,000 | 20270103 | Grids without items; margins through the edge of a box with a height |
| gb, gs | 4,000 and 900 | 20270104 | `fr` columns near the limit of the room; children that come and go |
| ag | 6,000 | 20270102 | Ordinary pages with absolute boxes and grids in each other |
| gz | 9,000 | 907 | A grid with any size, limit, ratio and place |
| gy | 9,000 | 4711 | Parts of gz in new combinations |
| mz | 6,000 | 20270102 | Nested blocks with margins |
| ns | 12,000 | 88117 | Parts of gz and mz in new combinations |
| ra, pp, px | 2,400, 2,400 and 4,000 | 20270107 | The two accepted shapes, and the second with px margins only |
| ep | 3,600 | none | Tracks in percent without items, every third combination |
| charts, charts-text | 13,824 and 5,400 | none | Charts as in shadcn, every combination |
| charts-random | 8,000 | 55001 | Random charts |
| charts-map | 18,545 | none | Every combination of the shapes that the first review found wrong, see the top of `edge_map.py` |
| charts-edges | 9,001 | 55003 | Grids without children and how far they scroll, tracks with a minimum in percent, blocks with a ratio around margins |

Four small sets made by hand (186 pages) are not here.

With the seeds above, `lost` must be what the issue says: 46 pages in `charts`, 0 in `charts-text`, and the pages that it names in the others.

## What to know

- The window is 280 by 160, for charts-edges 320 or 390 wide, for the charts 320, 390, 768 or 1280. Equal means at most 1.01 px apart.
- `ra` and `pp` consist of the accepted exceptions, so another seed loses values there too. In the other sets these shapes are
  rare: a ratio with a limit in percent, and a margin in percent, both in a box as wide as its content.
- The test host measures a text by its number of letters. Only texts of one-letter words break as in Chromium.
