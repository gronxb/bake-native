# #1008 against main: time of wrapped text on Android

Written before the first run. Nothing has been built or run yet.

- **Old side:** `d297aa706dde10bbc7c98c0f55efe1f6cb1304fe` (`main`, the base of #1008).
- **New side:** `a4e5c2a4c1cfc78a68a65fe6b190fd901b871ca8` (the approved head of #1008).
- **Program:** `benchmarks/text-mount`. The same page and the same counters on both sides; `diff` of the two `android-pages.sha256` prints nothing.
- **Rows that decide:** `text-wrapped-mount firstCommitMs`, `text-wrapped-update updateMs`, `text-wrapped-scroll mainCpuMs`.
- **Limit:** the whole 95 % range at +3 % or below, in each of the three rows.
- **First, the control:** old side against old side, 12 pairs, for `android-mount`, `android-update` and `android-scroll`. It is good when its 95 % range is at most 3 points wide and stays within -3 % and +3 %. Otherwise the row says CANNOT ANSWER.
- **Number of pairs:** the last line of each control gives it. If it is above 12, the control is repeated with that number in a new results folder.
- The numbers go here and into the PR text **before the new side runs**, and do not change after that:

| Kind | Pairs |
| --- | --- |
| `android-mount` | not known yet |
| `android-update` | not known yet |
| `android-scroll` | not known yet |

- **Change for `android-scroll` alone, after the trial of 2026-12-25 and before any run of the new side:** all four trial runs were invalid ("the list did not coast", the list moved 21 px). The page was `100vh` high beside the 8 px margin of `body`, so the page itself could scroll and took the first swipe. It is `90vh` now. `android-scroll` runs with APKs of both sides built from this commit, with a trial, a control and a number of pairs of its own. `android-mount` and `android-update` use no swipe and keep the APKs and the numbers of kit `2f1d2f6e0`. The limit is the same.
- Only the `wrapped` pages run (`TEXT_KINDS=wrapped`), in the control and in the comparison. No other row decides here.
- Place: an API 34 emulator on the MacBook Air. One device and one boot for the control and the comparison, the display at 60 Hz, nothing else running on the machine.
- Before the control, a trial of 2 pairs of each kind in a folder of its own. It only shows that the kit works and that the pictures are right. Its numbers do not count.
- **Invalid, and no result:** a reboot or another device between control and comparison; another build or other work on the machine during a run; a different number of pairs or another APK than in the control; pictures of the first pair that differ in their lines, or rows without 2 to 4 lines.
- A dropped pair is named with its reason and is not a time. "CANNOT ANSWER" is not a pass.
