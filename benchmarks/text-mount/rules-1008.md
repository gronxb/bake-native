# #1008 against main: time of wrapped text on Android

Written before the first run. Nothing has been built or run yet.

- **Old side:** `d297aa706dde10bbc7c98c0f55efe1f6cb1304fe` (`main`, the base of #1008).
- **New side of `android-mount`:** `a4e5c2a4c1cfc78a68a65fe6b190fd901b871ca8` (the approved head of #1008, without #514).
- **New side of `android-update` and `android-scroll`:** `2a1c3fa8eba5e66142b8a220f519538c70909f65` (`keep/1008-with-514`), built as `17cd40cdb34393c982d95182c4aadfd88114fea0`: `git diff --stat` between the two names one file, a test.
  - Changed on 2026-12-25 from `a4e5c2a4c`, before any run of a new side in these two kinds. The old side, the pairs and the limits did not change.
  - Why: #514 lands in the same PR and changes how lines are broken and measured. What lands has to be what is measured.
  - The mount row ran before that. The two mount rows of `rules-514.md` on `keep/514-text-bench` compare `main` with the code that lands.
  - If a repair changes the product code again, the new side is named here again before a run starts, never after.
- **Program:** `benchmarks/text-mount`. The same page and the same counters on both sides; `diff` of the two `android-pages.sha256` prints nothing.
- **Rows that decide:** `text-wrapped-mount firstCommitMs`, `text-wrapped-update updateMs`, `text-wrapped-scroll mainCpuMs`.
- **Limit:** the whole 95 % range at +3 % or below, in each of the three rows.
- **First, the control:** old side against old side, 12 pairs, for `android-mount`, `android-update` and `android-scroll`. It is good when its 95 % range is at most 3 points wide and stays within -3 % and +3 %. Otherwise the row says CANNOT ANSWER.
- **Number of pairs:** the last line of each control gives it. If it is above 12, the control is repeated with that number in a new results folder.
- The numbers go here and into the PR text **before the new side runs**, and do not change after that:

| Kind | Pairs |
| --- | --- |
| `android-mount` | 86 (first control, 12 pairs: -0.72 % [-5.14, +2.85], CANNOT ANSWER; it is repeated with 86; repeated: +0.18 % [-1.22, +1.08], good) |
| `android-update` | 40, see below. Two controls said CANNOT ANSWER: 12 pairs +0.40 % [-1.98, +1.65], 18 pairs +0.37 % [-1.61, +2.07] |
| `android-scroll` | not known yet |

- **One last control for `android-update`** (2026-12-25, agreed before it starts; the new side has not run in this kind): 18 pairs were not narrower than 12, 3.68 points against 3.63. So the number is not raised step by step, because a control that is repeated until it passes can pass by chance.
  - It has 40 pairs. It is good when its 95 % range is at most 3 points wide and stays within -3 % and +3 %, as before.
  - Good: the comparison follows with 40 pairs on the same boot. The limit is the same.
  - Not good: there is no further control of this kind on this device. The row says CANNOT ANSWER, and instruction counts are proposed for it instead of time.
- **Change of the page, for `android-scroll` alone** (2026-12-25, after the trial of 2 pairs, before any scroll control and before any run of the new side):
  - What: `.page` in `page/App.tsrx` is `90vh` high. It was `100vh`. Nothing else of the page changed.
  - Why: a `List` in a page that can scroll does not scroll on Android. This is a fault of `main`, #1107, and not one of #1008. The page stands inside the 8 px margin of `body`, so with `100vh` it was taller than its root and could scroll by 8 px (21 px on this screen). With `90vh` it fits, and the list is the only thing that scrolls.
  - Seen, old side only: all four trial runs were invalid, "the list did not coast", 21 px where the finger went 720 px. Then two swipes by hand: the first one moved everything by 21 px, the second one moved nothing. Before that, this file expected the second swipe to move the list. That was wrong.
  - **Start condition:** a trial of 2 pairs on the old side with this page and the unchanged checks. If all its runs are valid, a control and a number of pairs of its own follow, with the same limit. If a run is invalid again, the row stops here and says CANNOT ANSWER. The page is not changed a second time.
  - `android-mount` and `android-update` use no swipe. `android-mount` is done and keeps its result, from the APKs of kit `2f1d2f6e0`. `android-update` runs its last control of 40 pairs and its comparison with the APKs of the kit that `rules-514.md` names, `4283bccf7`, as `android-scroll` does. This was written before that control.
- Only the `wrapped` pages run (`TEXT_KINDS=wrapped`), in the control and in the comparison. No other row decides here.
- Place: an API 34 emulator on the MacBook Air. One device and one boot for the control and the comparison, the display at 60 Hz, nothing else running on the machine.
- Before the control, a trial of 2 pairs of each kind in a folder of its own. It only shows that the kit works and that the pictures are right. Its numbers do not count.
- **Invalid, and no result:** a reboot or another device between control and comparison; another build or other work on the machine during a run; a different number of pairs or another APK than in the control; pictures of the first pair that differ in their lines, or rows without 2 to 4 lines.
- A dropped pair is named with its reason and is not a time. "CANNOT ANSWER" is not a pass.
