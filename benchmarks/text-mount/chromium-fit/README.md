# How much wider than its box a line can be in Chromium

Run: `PW=<path of playwright> node <script>.mjs packages/core/fonts/Geist-Variable.ttf`. The output beside each script is
from Chromium 159.0.8154.6 on Windows. Every scale is a real one (`--force-device-scale-factor`), unless the script says
"emulated". With an emulated scale Chromium lays out in CSS px, so its results do not hold for a screen of that density.

| Script | Question |
|---|---|
| `step3.mjs` | How many steps of 1/64 device px may a line be wider than its box? One: 400 of 400 are kept, with two 0 of 400 |
| `four.mjs` | The lines of the four texts that #1008 draws on one more line |
| `scale.mjs`, `sizes.mjs` | The width of one line at other scales and font sizes: at 1,028 of 1,153 sizes it is over half a step too narrow |
| `paragraph.mjs` | Texts that a paragraph of the core breaks differently, because its step is 1/64 CSS px. By calculation, not drawn |
| `expected.mjs` | The lines of the 60 updates by the rule, before a run: 16,529, and 16,531 without the step |
| `sums.mjs`, `cmp.cjs` | Compare the counts of the device with sums of the font's widths. `cmp.cjs` reads `sums.json` and `tally-1008.txt` (`keep/1008-tally-raw`), as `tally.txt` |

Not measured: Chromium on Android or Linux.
