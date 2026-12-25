# Picture page: how high does a line of text stand

Not for time. It compares the height of each line on iOS, before and after "…" PR 1, with Chromium's. All texts are in
Geist from a file, so both sides draw the same letters. `rows.ts` has the paragraphs, for the app and for Chromium.

- Put `App.tsrx` and `rows.ts` over `examples/bench-scroll/src`, and `bake.config.ts` into `examples/bench-scroll`.
  Take them out again afterwards. Build the bundle twice: `VITE_BENCH_PICTURE=tall` and `VITE_BENCH_PICTURE=short`.
- Take a picture of each at scale 3. Read the ink rows of each line from the top of its row. A row is `heightOf(row)` px high.
- A line passes when its first and last ink row are within 0.5 px of Chromium's.
- `inherited-20` has no size on the text inside. Native draws it at 16 px until #1141 is repaired, so do not count it.

Numbers of Chromium, from `PW=<path of playwright> node benchmarks/text-mount/picture/chromium.mjs`:

```text
Chromium 159.0.8154.6, scale 3, device px from the top of the row
tall | wrapped-20 | height 180 | baselines 46 106 166 | ink 14-52 74-112 134-166
tall | pieces-15-20 | height 180 | baselines 46 106 166 | ink 14-52 74-112 134-166
tall | pieces-16-20 | height 182 | baselines 47 108 168 | ink 13-53 74-115 136-168
tall | one-font-20 | height 180 | baselines 46 106 166 | ink 14-52 74-112 134-166
tall | styles-15-20 | height 180 | baselines 46 106 166 | ink 14-52 74-112 134-166
tall | styles-16-20 | height 182 | baselines 47 108 168 | ink 12-53 74-115 136-168
tall | clamped-15-20 | height 240 | baselines 46 106 166 226 | ink 14-52 74-112 134-172 194-232
tall | clamped-16-20 | height 242 | baselines 47 108 168 228 | ink 13-53 74-115 136-174 196-234
tall | pieces-15-21 | height 189 | baselines 47 110 173 | ink 15-53 78-116 141-173
tall | inherited-20 (native is wrong until #1141) | height 180 | baselines 46 106 166 | ink 14-52 74-112 134-166
short | wrapped-14 | height 126 | baselines 37 79 121 | ink 5-43 47-85 89-121
short | pieces-15-14 | height 126 | baselines 37 79 121 | ink 5-43 47-85 89-121
short | pieces-16-14 | height 128 | baselines 38 81 123 | ink 4-44 47-88 91-123
short | one-font-14 | height 126 | baselines 37 79 121 | ink 5-43 47-85 89-121
short | styles-15-14 | height 126 | baselines 37 79 121 | ink 5-43 47-85 89-121
short | clamped-15-14 | height 168 | baselines 37 79 121 163 | ink 5-43 47-85 89-127 131-167
short | wrapped-17 | height 153 | baselines 41 92 143 | ink 9-47 60-98 111-143
short | pieces-15-17 | height 153 | baselines 41 92 143 | ink 9-47 60-98 111-143
short | clamped-15-17 | height 204 | baselines 41 92 143 194 | ink 9-47 60-98 111-149 162-200
```
