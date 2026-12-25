# #514 against #1008: time of a text's first mount and first drawing on Android

Written before the first run. Nothing has been built or run yet. Results are added as they come; the limits do not change.

#514 breaks lines, and measures widths, at 64 times the size on the screen. A label is then shaped twice for its first drawing, once on the old side. A wrapped text is shaped twice on both. A label's first mount is where it can cost most.

- **Old side:** `affb819bd3bf85bfc0c6b9285734723e971688e5`, the head of #1008.
- **New side:** `2a1c3fa8eba5e66142b8a220f519538c70909f65` (`keep/1008-with-514`: #1008 and #514 land together). `native/android/bakenative/src/main` is that of `d7386dcfb5cc40879084db5d9028395db152f4fd`. A later commit counts as the same side only when `native/android/bakenative/src/main` has no difference.
  - What is built is `17cd40cdb34393c982d95182c4aadfd88114fea0`, the head that lands. It counts as the same side: `git diff --stat 2a1c3fa8e 17cd40cdb` names one file, the test `TextLinesInANarrowBoxTest.kt`.
- **One kit for all rows that are still open**, those of this file and `android-update` and `android-scroll` of `rules-1008.md`: kit `4283bccf7`, three APKs, `d297aa706` (`main`), `affb819bd` and `17cd40cdb`, with the same kit files. The checksums of the APKs and of the pages stand beside the results.
- **Program:** `benchmarks/text-mount`, the pages `text-label-remount` and `text-wrapped-remount`, kind `android-remount`. `diff` of the two `android-pages.sha256` prints nothing.
- **What a page does:** 60 times it replaces all its texts by new views with new words: 100 labels of two words on one line, or 24 texts of 2 to 4 lines. All of them are on the screen, so each is measured and drawn for the first time. No word comes twice, so no kept size helps.
- **Rows that decide, two:** `remountMs` of each page, the CPU time of the main thread for one remount. Work of the render thread is not in it.
- **Limit:** the whole 95 % range at +3 % or below, in each of the two rows.
- **The sum against `main`, the same limit:** `d297aa706dde10bbc7c98c0f55efe1f6cb1304fe`, on which #1008 stands, against the new side. It runs after the row against #1008, on the same boot, with the same pages, number of pairs and control. A row passes when both ranges are at +3 % or below. If only this one is above, the coordinator hears it before anything else is done.
- **Trial:** 2 pairs, old side against old side, in a folder of its own. It shows that the kit works and that the pictures are right. Its times are used once, for the planted slowdown, and to see how long a pair takes. None of its numbers counts, so it may run on an earlier boot.
- **Planted slowdown:** the old side with a fixed time of work for each text that is measured, 10 % of the trial's time for one text of that page (8 % before 2026-12-25, changed before any run). Both slowdowns are in one commit, each for its own page. The work runs once for each new text, also when a text is measured more than once in a remount, and it uses the CPU of the main thread: it is no sleep. The time and the SHA go here before the control starts.
- **First, the control:** old side against old side, 12 pairs. It is good when its 95 % range is at most 3 points wide and stays within -3 % and +3 %.
- **Number of pairs:** the last line of the control gives it. If it is above 12, the control is repeated **once**, with that number, in a new results folder. If it is not good then, the row says CANNOT ANSWER, and counts of instructions are proposed for it, as in #985.
- The number goes here and into the PR text **before the new side runs**, and does not change after that:

| Row | Pairs | Planted work for each text | SHA of the planted side |
| --- | --- | --- | --- |
| `text-label-remount` | not known yet | 32,480 ns (trial: `remountMs` 32.480 x 0.10 / 100 labels) | `cbc3066ca2b9c5b0e5caf60ff2fc5b94f76627ce` |
| `text-wrapped-remount` | not known yet | 110,896 ns (trial: `remountMs` 26.615 x 0.10 / 24 texts) | `cbc3066ca2b9c5b0e5caf60ff2fc5b94f76627ce` |

`remountMs` of the trial is the mean of its four runs, two pairs of one APK: 32.877, 32.850, 31.520, 32.675 and 22.417, 27.649, 28.158, 28.236 ms.

- **Second, the planted slowdown:** with the same number of pairs, before the new side runs. It must say "ABOVE 3 %". Otherwise the row says CANNOT ANSWER.
- **A row goes on by itself:** a bad control of one row does not stop the other.
- **Pictures of the first pair:** 100 labels on one line each, or 24 texts of 2 to 4 lines, all of them visible, and no text cut. Lines of the old side may break inside a word: that is the fault #514 repairs. Name those texts.
- **For the report, no limit:** the number of shaped words for each label on `main`, the old side and the new side.
- **Order:** trial, control, planted slowdown, the row against #1008, the row against `main`. The rows of `rules-1008.md` follow in a lease of their own, with their own controls.
- **Place:** an API 34 emulator on the MacBook Air. One device and one boot for control, planted slowdown, comparison and the sum against `main`, the display at 60 Hz, nothing else running on the machine.
- **The lease lives 3 hours.** If it would end inside the comparison with `main`, that part does not start: a new boot needs its own control and planted slowdown.
- **Invalid, and no result:** a reboot or another device in between; another build or other work on the machine during a run; a different number of pairs or another APK than in the control. A dropped pair is named with its reason and is not a time. "CANNOT ANSWER" is not a pass.
