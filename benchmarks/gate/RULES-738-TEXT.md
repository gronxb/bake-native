# Rules for the two rows about a commit of text on iOS (#738)

Written on 25 December 2026, before the program ran for the first time. The audit set the limits.

The rows `all` and `one` of `ios` time a background write straight to the host, not a commit. These two rows time the commit.

- Bench: `gate.py text` of this kit, at the commit `KIT` below. The commit that names it changes only this file.
- KIT: `6c38fe339f87c398b3af951ea663859f0b362b8c`
- Old side `31b3670504560800c4dc2810bbed1024900addd5`. New side: the newest `main` when the builds start. Its commit is written here before the control runs. If that `main` does not build, `a29a8db1adc8994c37615c0fd6ccc00f878f1da8`, the new side of the earlier rows.
- New side: not chosen yet.

| Row | One sample | Limit |
| --- | --- | --- |
| `repaint` | 40 paragraphs of five texts change their class between red and blue text, one commit | whole 95 % range at most +3 % |
| `relayout` | the same 40 change their class between 12 px and 22 px text, one commit, another number of lines | whole 95 % range at most +3 % |

- The class changes are in the time, because a renderer makes them too.
- **Drawing the text is not in the time.** The clock stops when the commit returns. On iOS a label draws in the display pass after that, and the bench never waits for one: its view is in no window. So a cost in drawing alone does not show in either row. What is in the time: styles, measuring, line breaking, and handing text and frames to the views.
- **Order:** the kit's tests, both builds, one trial on each side, the control (old against old, 40 pairs), the planted work (40 pairs), the comparison (40 pairs).
- **Trial:** its times do not count. It says whether each row does its work on both sides.
- **Control:** at most 3 points wide and within 3 % of 0, otherwise the row says "CANNOT ANSWER". If it asks for more than 40 pairs, control, planted work and comparison all take that number, in a new results folder, once.
- **Planted work:** the second side waits 10 % of the row's own time in each sample. The whole 95 % range has to lie between +7 % and +13 % in both rows. The comparison does not start without it.
- **Each sample proves its work, outside its time:** the host calls of its commit are above 0 and the same as in the first commit, and one paragraph, each in its turn, shows the new color or number of lines in its view. Before the samples, all 40 are looked at, for both classes. One wrong sample fails the run.
- **Host calls** of one commit are printed for both sides. If the new side makes more, the report names the call.
- The first pair also prints what the old rows `all` and `one` leave for their commit: how many views had the new background before it, and its host calls.
