#!/usr/bin/env bash
# moved.sh <adb serial> <folder with base.apk, control.apk and head.apk>   Scrolling without a finger and without momentum: the page
# tests/scroll/bench of the example app, moved from code. ScrollBench.kt calls scrollBy on the list in every frame by half a row, and moves the
# page around it, whose header is sticky and slanted, and a second page with an ordinary sticky header. Each build has its own application ID, so all three are installed at once. control.apk is
# base.apk with another ID. Needs API 29 or later, because the base does not install below.
#
# Fixed before the first run: 40 pairs of base against control, then 40 pairs of base against head, alternating which build goes first. One
# measurement is a new process, 180 frames to warm up and 300 measured ones: 150 rows. A run that moved less fails.
# Changed on 23 December 2026 after a run that ended in its control at one launch with 296 frames, before any head was measured: a launch with
# too few frames is measured again at once, at most 8 in the whole run. More than 8, or 3 more of the head than of the base beside it: no answer.
#   bind, measure, draw   the time of a frame in scrollBy, in measuring and layout, and in recording what is drawn (Android's FrameMetrics)
#   frame                 the three together
#   main thread           CPU time of the main thread for each frame, also outside these parts
#   sticky slanted        one scrollTo of the page, timed alone after the frames: its header is drawn with a matrix
#   sticky ordinary       the same without a matrix, as on a normal page. The changed code does not run there, so its row has times and no verdict
# Each row also says how often the changed code ran, for each side: per frame, or per scrollTo. Where it never ran the row says "not covered"
# and gives no verdict. The builds count it at the same places, one addition each time.
# A row cannot answer when base against control has a 95 % range wider than 3 points or a median beyond 1 %. TOO SLOW is a median above 3 %.
# "frame" and "main thread" both have to answer, else the run ends after base against control and says so. A single part that cannot answer is only printed, as "frame" has it too; one that answers counts.
# About 20 minutes for the control and 20 for the comparison. Exit status: 0 within the limit, 1 TOO SLOW or a failed run, 2 CANNOT ANSWER.
set -eu
[ $# = 2 ] && [ -f "$2/base.apk" ] && [ -f "$2/control.apk" ] && [ -f "$2/head.apk" ] || { sed -n 2p "$0"; exit 1; }
. tools/android-ime-probe/scales.sh; A="adb -s $1"; need_normal_scales
exec node "$(dirname "$0")/moved.mjs" "$1" "$2"
