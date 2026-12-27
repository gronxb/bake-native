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

A failure ends the run. Nothing is dropped, and no run is repeated in its folder.

## Commands

One clean checkout `src` with `node_modules` and `native/hermes/artifacts`. `kit` is this folder in the checkout of this branch.

```sh
for side in old:ba70d1514e31b841428afc402b24a1084d6f7891 new:c43175552a7a0b49fdf7efac3bbb3bed4814b2e4 planted:2f5a5ca299d89794af4276522b80ede79354a628; do
  git -C src checkout -q --detach ${side#*:} && (cd src && pnpm install --frozen-lockfile && pnpm build) &&
    bash $kit/build.sh src out/${side%%:*} android && bash $kit/build.sh src out/${side%%:*} ios || break
done
```

The jar for the swipes is built as in `../text-mount/README.md`.

```sh
export SERIAL=<serial> API=34 FLING_JAR=<fling.jar>
node $kit/pairs.mjs trial android out results/trial34 price wrapped arabic korean coins
node $kit/pairs.mjs run android out results/a34-scripts arabic korean
node $kit/pairs.mjs run android out results/a34-mount price wrapped
node $kit/pairs.mjs run android out results/a34-coins coins
API=28 node $kit/pairs.mjs run android out results/a28-mount price wrapped   # SERIAL of the Android 9 device
SIM=<simulator> node $kit/pairs.mjs run ios out results/ios arabic korean
```
