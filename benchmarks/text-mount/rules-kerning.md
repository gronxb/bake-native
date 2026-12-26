# Kerning over a color, step 1, against the code before it: time

Written on 2026-12-26, before the first run of any of these pages. Results are added as they come; the limits do not change. Part of #1159.

A host that measures each text of a paragraph apart gives no kerning between two texts. The core now asks for it: the width of the two letters at the
color, less the width of each one. On Android a pair that is not known goes behind the second text, in the question that text needs anyway: four letters more
to shape and no JNI call more. On iOS it is one measure more, and one for a letter that was never measured alone. A known pair is one look into a table of 512.

- **Old side:** `7fce2437220c9d3107cb885ebd599068f380f57a`: `main` with #1313 (train 144).
- **New side:** `7c976484d411108bad6bf24e5fc0e2696e831681`: the old side with the kerning (#1328). Its Rust tests are green. If a repair changes the core or a
  host, the new commit goes here before its first run.
- **Planted slowdown:** `335bea5f99936723bb2690e7839ca6bc8a1cf195`: the old side with more work for a paragraph with texts inside. On Android 15 of 100
  paragraphs are shaped once more when they are mounted, 60 of 100 when they change. On iOS each waits 50 microseconds.
- **Two kinds of text**, both of 2 to 4 lines in two colors, where the color changes inside a word. The texts with an even number are Latin at that place,
  the others Korean. No word comes twice.

| Kind | The two letters at the color | What it shows |
| --- | --- | --- |
| `kerned` | another pair in each text: 1,000 on the mount page, 6,100 on the update page | the price of a pair at first sight |
| `repeated` | one of eight pairs | the price of a pair that is known |

- **Rows that decide, eight:**

| Row | Program | Is |
| --- | --- | --- |
| Android `text-kerned-mount`, `text-repeated-mount` | this folder, `rounds.mjs` | `firstCommitMs`, 1,000 rows |
| Android `text-kerned-update`, `text-repeated-update` | the same | `updateMs`, 100 rows, new texts in each update |
| iOS `text-kerned-mount`, `text-repeated-mount` | this folder, `run.py ios-mount` with `TEXT_KINDS="kerned repeated"` | `firstCommitMs`, 1,000 rows |
| iOS `kerned`, `repeated` | `gate.py kerning` at `262c375635eb7ea9520594e5424d9a68cc994c8c` (`keep/kerning-commit-bench`) | one commit that gives 40 paragraphs new texts |

- **Limit:** the whole 95 % range at +3 % or below, in each of the eight. If a `kerned` row is above it, the audit gets the numbers before anything is
  made shorter, for example before a script is left out.
- **0 B on Android** in a commit that changes no text: `CommitAllocationDeviceTest`, with
  `aCommitThatMovesAParagraphWithAColorBetweenKernedLettersAllocatesNothing`, at the new side, API 28 and 34.

## Android: rounds

The method is that of [rules-ellipsis.md](rules-ellipsis.md) and the last section of [rules-514.md](rules-514.md): a round is old, old, new, and in every
second round the planted side. "ok" needs a control at most 3 points wide and within -3 % and +3 %, a planted side whose middle is between +7 % and +13 % in each
lease and whose whole range is above +3 %, and the whole range of the new side at +3 % or below. Nobody looks at a number before the last lease.

**The rounds, calculated before any lease.** `needed` of `trial-pieces.mjs` gives the fewest rounds with a chance of 90 % or more of an "ok" without a
difference, when the spread was measured with 12 starts. A run takes about 3.9 s for a mount and 21 s for an update.

| A pair of old runs spreads | Mount page | Update page |
| --- | --- | --- |
| 2 % | | 24 rounds, 1 lease, 29 minutes |
| 2.5 % | | 48 rounds, 2 leases, 59 minutes |
| 3 % | 48 rounds, 1 lease, 11 minutes | 48 rounds, 2 leases, 59 minutes |
| 3.5 % | | no time |
| 4 % | 96 rounds, 1 lease, 22 minutes | no time |
| 5.2 % | 180 rounds, 2 leases, 41 minutes | no time |
| 6 % | 216 rounds, 2 leases, 49 minutes | no time |
| 7 % | no time | no time |

- **Expected: 180 rounds for each mount page and 48 for each update page.** That is 200 minutes of runs for the four rows. The spreads behind it, 5.2 % and
  3.0 %, are not measured on these pages. They are what the plan of #514 for `wrapped` comes from: 120 rounds with a 96 % chance, 48 with 98 %.
- **The trial decides the number:** `TRIAL=kerning trial-pieces.mjs run <old> <results>`, 12 starts of the four pages, about 12 minutes. Its spread goes through the
  same calculation. The rounds and leases of each row are written here before the first lease, and do not change after that.
- **The planted side has a trial too,** in a lease of its own: `run <planted> <results> planted`, then `size`. Each page has to be 7 to 13 % slower. If not, only the two
  shares change, once, and the new commit goes here. If the size is wrong again, the audit decides.
- **A page with "no time"** gets no time row. The audit decides then what takes its place, for example the counts of measures.

## iOS: pairs

| Program | Pairs | Why |
| --- | --- | --- |
| `ios-mount` | 30 | The controls of 20 pairs of rules-ellipsis.md were 0.95 to 2.2 points wide, so a pair spread by 0.9 to 2.1 %. At 2 %, 20 pairs give an "ok" without a difference in 93 % of the cases, 30 in more than 99 %; at 2.5 % in 72 % and 93 %. |
| `gate.py kerning` | 40 | As the two text rows of #738. At 3 % 40 pairs give 93 %. |

- Control, planted work and comparison run in one job on one boot, with the same number of pairs. Before each part both sides start twice, and these starts do not count.
- `ios-mount`: the planted side has to say "ABOVE 3 %" in both rows. `gate.py kerning prove`: its whole range lies between +7 % and +13 %.
- A control that is not good, or planted work that is not seen, ends the row as CANNOT ANSWER. It goes to the audit, and there is no second try without its word.
- `gate.py kerning` runs once with `TEST_RUNNER_GATE_STILL=1` before its control. The program has to fail in both rows then.

## Order and place

1. The tests of the new side, and the 0 B on both API levels. A red one ends it here.
2. The page files of the three builds are the same: `diff` of any two `android-pages.sha256` or `ios-pages.sha256` prints nothing.
3. iOS on a simulator on the Mac mini, Android on an API 34 emulator on the MacBook Air. Nothing of ours runs beside a row.
4. The pictures of the first pair: 2 to 4 lines, the second color from inside a word on. A line can break at another place on the new side where the kerning makes
   a word narrower. Name those rows.

## Limits

- `firstCommitMs`, `updateMs` and the commit of `gate.py` end before a frame is drawn, so the time to draw is not in these numbers.
- A Korean pair of `kerned` has syllables that are rare in real text, so its glyphs are often seen for the first time. The old side measures them too, as a part of the text.
- Never built and never run yet. `rows.test.ts` checks the pages with estimated letter widths.
