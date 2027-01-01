# Comparison of offset* and client* with Chromium (#1722)

Measuring files only, not for a merge. Parent commit: `4f4bbd3d78dc`. New commit: `2e21823dad49`.

- `right-to-wrong-nowin.tsv`: the 55 of 279,450 values that were right at the parent and are wrong now.
- `right-to-wrong-win.tsv`: the 43 on a host that gives a Modal its own window.
- `values.tar.gz`: `data/` (the trees, and what Chromium 159.0.8154.6 says) and `native/` (what the real core says; `base` is the parent, `mine` the new commit).
- `scripts/`: how the values were made.

Sets: g1 and g2 have 300 trees at scale 1, g3 has 200 at scale 2, g4 has 200 at scale 2.625. The page is 320 x 480.

    tar xzf values.tar.gz
    node scripts/list55.mjs nowin              # makes the list again; also: win
    BAD=20 node scripts/cmp.mjs g3 mine.nowin 2   # the totals of one set; the scale only for g3 and g4
    zsh scripts/compare.sh <repository> check  # runs the core of a checkout (Hermes artifacts needed)
    node scripts/cmp.mjs g1 check.nowin

Trees: `node scripts/gen.mjs 101 300 g1.json`, `node scripts/gen.mjs 202 300 g2.json calm`, `node scripts/gen.mjs 303 200 g3.json`.
The seed of g4 was not written down, so use the file. `node scripts/html.mjs g1.json g1.html` makes the page for Chromium;
it writes its values between two `@@`. Open it with `--window-size=320,480 --force-device-scale-factor=<scale>`.

A value of the list counts as "other box" when the layout puts the element or its offsetParent more than 0.6 px from Chromium's place or size.
With a Modal window the root of the test is at 13,29, and a box is also compared without that.
