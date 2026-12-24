# A commit from JavaScript with `onLayout`

Not for `main`. The row of #738 for #929: what one commit from JavaScript costs on a page with 100 `onLayout` handlers.

```sh
./build.sh "$OLD" "$OUT/old" && ./build.sh "$NEW" "$OUT/new"
node run.mjs control "$OUT/old" "$OUT/old" "$RESULTS" 40
node run.mjs compare "$OUT/old" "$OUT/new" "$RESULTS" 40
```

Run it alone on the machine. If the control asks for more pairs, repeat it once with that number in a new folder, and write the number into #738
before `compare`.

## What is timed

One sample is a commit through the checkout's own session (`applyBatch`), on Hermes, with a mock host: the command, the layout, the handlers
that are told, and then the frame callback if the commit asked for one. The time between the two is not in it. A run gives the median of
2,000 commits after 200 that do not count. Each commit gives one box another height, 20 or 21. Only the place of that box differs:

| Row | The box | Handlers told | Limit |
| --- | --- | --- | --- |
| `none` | below the 100 observed boxes | 0 | 3 % |
| `one` | the last observed box | 1 | 100 µs more for one commit |
| `all` | above them, so all move | 100 | 100 µs more for one commit |

The whole 95 % range must be at or below the limit. The control must be steady in %, as in every row of #738, and is also printed in µs.

## What the program checks in every run

- Each commit wrote to the host and told exactly the number of handlers in the table.
- A commit of `none` asks for no frame at all. Before the first commit no frame is due, and a frame that the page asks for itself is counted
  and runs. Otherwise the zero would prove nothing.
- In `one` and `all` either every commit asks for a frame or none does, and the frame callback does not ask for another. The report shows
  the number on each side.
- The console stays empty, so there was no "ResizeObserver loop" message.

## Why these limits

In `none` #929 has nothing to tell and no frame to ask for, so the row has the limit of all other rows. In `one` and `all` it pays on purpose:
it reads all boxes a second time and runs one frame callback. That cost depends mostly on the number of observed boxes, not on how many changed or how
long the commit takes, so a percentage would say more about the size of the page than about the change. 100 µs is the limit that #929 has for a frame
of a transition. It is 0.6 % of a frame at 60 Hz and 1.2 % at 120 Hz.

## What it does not show

- The host's work for a frame that it would not have drawn otherwise, and the wait until that frame.
- The renderer: React and Octane make the command, and it is the same on both sides here.
- A phone. The time is that of one Mac.
- Single slow commits, for example while memory is collected: the number is a median.
- Handlers that commit again, handlers at several depths, and `layout` instead of `parentlayout`.
- Which change made a difference. Between two versions it is the whole path: core, runtime and session. For #929 alone, build the commit before
  it and the commit with it.
