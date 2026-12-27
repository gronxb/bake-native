# The timed pairs of #1498

Not for `main`. #1498 asks the host for each word that may be wider than a box of fixed width and height, and for every such word of a text that wraps. These pairs measure what that costs.

| Row | Page | Limit | Runs on |
| --- | --- | --- | --- |
| `price` | 1,000 different prices, each in the fixed box of `CoinList` | +1 % | Android 14 and 9 |
| `wrapped` | 1,000 ordinary paragraphs of 4 to 9 words | +1 % | Android 14 and 9 |
| `arabic` | 40 paragraphs of 120 words, no height | +3 % | Android, iOS |
| `korean` | the same in Korean | +3 % | Android, iOS |
| `coins` | the scroll of `react/coin-list`, 8 measured swipes | +3 % | Android 14 |

A mount row is the host's own time of the first commit, the middle of 3 starts. The scroll is the CPU time of the main thread, as in `../gate/android`.

## Sides

| Folder | Commit |
| --- | --- |
| `old` | `ba70d1514e31b841428afc402b24a1084d6f7891`, `main` before the PR |
| `new` | `c43175552a7a0b49fdf7efac3bbb3bed4814b2e4`, the PR |
| `planted` | `2f5a5ca299d89794af4276522b80ede79354a628`, `old` with one more question for each text |

## The rule, fixed before any run

1. Control: 10 pairs of `old` and `old`. `s` is the standard deviation of the change within a pair.
2. Pairs: (2.93 `s` / limit)², rounded up, at least 10. The number is written down before the next step, and no pair is added later. More than 40 is "CANNOT ANSWER".
3. Planted: 10 pairs of `old` and `planted`. The lower end of the 95 % range has to be above the limit, or the row cannot be answered.
4. `old` and `new`, in turned order. A row passes when the upper end of the one-sided 95 % range is at or below its limit.

Nothing is dropped, and no run is repeated in its folder.

## Where and when it runs

- **The time is the app's own.** The host reads its clock before and after the first commit (`firstCommitMs`) and logs the number. No clock on the starting machine and no `adb` call is in it, so a slow way to the device makes a run longer and no row slower.
- `run-android.sh` starts on the Mac mini in `slot bench`. It takes the file that holds the merges, looks at the load and at our processes there, and gives the file back, also after an error. After 20 minutes the merge queue gets a turn between two pairs, 10 minutes at most.
- **The emulator can run on another machine.** Nothing here looks at that one, so the list of `../text-mount/host-processes.txt` is not used and stays empty. A lane on it runs its own check, from before the start until a minute after the end, at least once in each pair. Its processes stay there. Back comes one file, `WORDS`, with a line for each look: `2026-12-28T09:00:00Z quiet`, `... not quiet` or `... ours`.
  - **A word is about the whole time since the word before it** (the CPU used in between), not about one instant. When that time reaches back into the pair before, it marks that one too.
  - `ours`: a build, a test or a lease of ours ran there, but not the lease of this run, which ends at least a minute after the last pair. Inside a pair it makes the whole run void: `judge` prints no number.
  - The lines come as plain text in a message, and the lane that starts the run writes the file: one message with a new `quiet` for the start, one with all lines after the end. No names of programs.
  - The words carry the clock of that machine and the pairs the one of the starting machine. So both look at their clock before each start (`sntp time.apple.com`), and nothing starts when one is 1 s or more off.
  - A start needs a `quiet` that is at most 5 minutes old. It waits 10 minutes for it.
  - The answer needs a word for each pair. One pair without a word, and nobody answers. A `not quiet` marks its pair: the verdict is made with all pairs and without the marked ones and has to be the same, and more than 15 % marked pairs of a step close the row.
- **The time limit comes from the trial:** its slowest side, for 60 pairs, and a quarter more, but 90 minutes at most. The turns of the merge queue are not in it: 10 minutes at most after each 20 come on top, so a limit of 90 holds the device for up to 130. When 30 pairs do not fit into 90 minutes, no run starts: then nobody lowers the pairs or the starts, and it goes to the audit. When the pairs that the control asks for do not fit any more, the row is "CANNOT ANSWER" before the planted side runs.
- **A run that breaks off is void**, also when the way to the device drops, or hangs for 5 minutes. So is one with a word `ours`. It has printed no number, and nobody opens its files. It may start once more, in a new folder, and only once.

## Commands

One clean checkout `src` with `node_modules` and `native/hermes/artifacts`. `kit` is this folder in the checkout of this branch.

```sh
for side in old:ba70d1514e31b841428afc402b24a1084d6f7891 new:c43175552a7a0b49fdf7efac3bbb3bed4814b2e4 planted:2f5a5ca299d89794af4276522b80ede79354a628; do
  git -C src checkout -q --detach ${side#*:} && (cd src && pnpm install --frozen-lockfile && pnpm build) &&
    bash $kit/build.sh src out/${side%%:*} android && bash $kit/build.sh src out/${side%%:*} ios || break
done
```

```sh
export SERIAL=<serial> API=34 WORDS=<file>
bash $kit/run-android.sh trial out results/trial34-arabic arabic
bash $kit/run-android.sh run results/trial34-arabic out results/a34-arabic arabic
node $kit/pairs.mjs judge results/a34-arabic $WORDS    # when WORDS has the words for the whole run
```

The same for `korean`, `price wrapped` and `coins`, each with its own trial. `coins` needs FLING_JAR, the jar for the swipes, built as in `../text-mount/README.md`. `API=28` and the SERIAL of the Android 9 device: `price wrapped`.

```sh
SIM=<simulator> node $kit/pairs.mjs run ios out results/ios arabic korean && node $kit/pairs.mjs judge results/ios
```
