# Rules for the two rows about a commit of text on iOS (#738)

Written on 25 December 2026, before the program ran for the first time. The audit set the limits.

The rows `all` and `one` of `ios` time a background write straight to the host, not a commit. These two rows time the commit.

- Bench: `gate.py text` of this kit, at the commit `KIT` below. The commit that names it changes only this file.
- KIT: `6635d75eb1a09b2d05c0923e34372663e00b1b20`
- Old side `31b3670504560800c4dc2810bbed1024900addd5`. New side: the newest `main` when the builds start. Its commit is written here before the control runs. If that `main` does not build, `a29a8db1adc8994c37615c0fd6ccc00f878f1da8`, the new side of the earlier rows.
- New side: not chosen yet.

| Row | One sample | Limit |
| --- | --- | --- |
| `repaint` | 40 paragraphs of five texts change their class between red and blue text, one commit | whole 95 % range at most +3 % |
| `relayout` | the same 40 change their class between 12 px and 22 px text, one commit, another number of lines | whole 95 % range at most +3 % |

- The class changes are in the time, because a renderer makes them too.
- **Drawing the text is not in the time.** The clock stops when the commit returns. On iOS a label draws in the display pass after that, and the bench never waits for one: its view is in no window. So a cost in drawing alone does not show in either row. What is in the time: styles, measuring, line breaking, and handing text and frames to the views.
- **Changed on 25 December 2026, 06:39, before any control:** the first trial stopped on the old side `e9e8f7ee5` of another row (#444, "…"). The program asked for three different numbers of lines in `relayout`: at the start (16 px), at 12 px and at 22 px. It found 3, 2 and 3. Now the two sizes have to differ from each other, and `relayout` is not compared with the start any more. The start is never timed, and these rules never asked for that difference. `repaint` keeps the check. No size, number of pairs or limit changed. The coordinator decided it and the audit agreed to drop only this comparison. No number that counts had been seen: no control, no planted run and no comparison had run, and the new side had not run at all. The stopped trial had written the times of the old side into its log, as each trial does. They do not count and played no part in the decision.
- **Proof that a commit that does nothing is still caught:** with `TEST_RUNNER_GATE_STILL=1` the class stays the same. The program has to fail in both rows. That run comes before the trial and does not count.
- **Pull requests that stack on "…" PR 1 (#444)** (written on 25 December 2026, 07:10; the audit asked for it): each of them, now #1000's part, #1017 and #974, is measured in both rows against `main` from before PR 1, and not only against its own parent. So several costs of 2 % do not add up unseen. PR 1 alone took +2.46 % [+1.97, +2.94] in `repaint` and +2.22 % [+2.01, +2.36] in `relayout` (`e9e8f7ee587e59602d0bf48b8a908efce6f06a12` against `9b9a88dde8dc0d9af58c536828a7427043e4762f`, 40 pairs). A sum above 3 % goes to the audit with its parts. The commit used as "before PR 1" is written here before the control of that run.
- **Order:** the kit's tests, both builds, one trial on each side, the control (old against old, 40 pairs), the planted work (40 pairs), the comparison (40 pairs).
- **Trial:** its times do not count. It says whether each row does its work on both sides.
- **One boot:** planted work, control and comparison are one job on one boot of the simulator. Another boot voids the row before its numbers are read.
- **Control:** at most 3 points wide and within 3 % of 0, otherwise the row says "CANNOT ANSWER". If it asks for more than 40 pairs, control, planted work and comparison all take that number, in a new results folder, once.
- **Planted work:** the second side waits 10 % of the row's own time in each sample. The whole 95 % range has to lie between +7 % and +13 % in both rows. The comparison does not start without it.
- **Each sample proves its work, outside its time:** the host calls of its commit are above 0 and the same as in the first commit, and one paragraph, each in its turn, shows the new color or number of lines in its view. Before the samples, all 40 are looked at, for both classes. One wrong sample fails the run.
- **Host calls** of one commit are printed for both sides. If the new side makes more, the report names the call.
- The first pair also prints what the old rows `all` and `one` leave for their commit: how many views had the new background before it, and its host calls.
