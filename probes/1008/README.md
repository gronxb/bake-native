# The checks of #1008 before its label

Not for `main`. This branch is #1008's head `66fdf74379d33c33278dac7bb39e62e8a55d95e7` with one picture test, one parity5 screen and this file.
**Nothing here has been compiled or run yet.**

- `OLD` = #950 at `f67e60873c0db48f4046f7b63f633d7e62e60191`
- `NEW` = #1008 at `66fdf74379d33c33278dac7bb39e62e8a55d95e7`

Two clean checkouts, `old` and `new`, on a machine with the Android SDK and Java. `kit` is a checkout of this branch. Steps 1 and 2 need no device.

## 1. Red at `OLD`, green at `NEW`

```sh
T=native/android/bakenative/src/test/kotlin/com/bakenative
git -C old checkout 66fdf74379d33c33278dac7bb39e62e8a55d95e7 -- $T/TextLineBoxTest.kt $T/TextLineBreaksTest.kt
for side in old new; do
  (cd $side && rm -rf native/android/bakenative/build/test-results/testDebugUnitTest &&
    sh native/android/gradlew --project-dir native/android :bakenative:testDebugUnitTest \
      --tests com.bakenative.TextLineBoxTest --tests com.bakenative.TextLineBreaksTest)
  (cd $side && node tools/ci-gradle-tests.ts native/android :bakenative:testDebugUnitTest) | tee $side.txt
done
(cd new && sh native/android/gradlew --project-dir native/android :bakenative:testDebugUnitTest)   # then all Android unit tests
```

The two test files at `NEW` have the rule `CoreFontAnswers`, which the red commits in the PR do not have. `144b1bb7ba1bdbc8ab90b08add369761bf833035` (`test/1008-red`) is `OLD` with these two files. Each test runs at API 28 and at API 34.

| Test | `OLD` | `NEW` |
| --- | --- | --- |
| `TextLineBoxTest`, all but the two below | red, and the failing line compares rows of ink | green |
| `aLineInABoxOfItsOwnHeightStandsOnChromiumsBaseline`, `twoLines` | green: they are the controls | green |
| `TextLineBreaksTest` | red in at least `leftToRight` and `aBoxOfTheWidthOfItsTextKeepsItsLines`, and the failing line compares a number of lines | green |

A test that does not compile, or that fails before it draws, is not a red run. Which other tests of `TextLineBreaksTest` are red at `OLD` was not worked out.

## 2. Pictures from the host's own drawing code

Six wrapped texts: right-to-left, justified, underlined, right-to-left underlined, justified underlined, justified struck through.

```sh
for side in old new; do
  cp kit/$T/TextLinePictures.kt $side/$T/
  (cd $side && BAKE_TEXT_PICTURES="$PWD/../pictures/$side" sh native/android/gradlew --no-daemon --project-dir native/android \
    :bakenative:testDebugUnitTest --rerun --tests com.bakenative.TextLinePictures)
done
ls pictures/old pictures/new        # expected: 24 files each (6 texts, API 28 and 34, 2x and 2.625x)
```

Without `BAKE_TEXT_PICTURES` the test is skipped. What to look at in `new`:

- sharp letters of the same size as in `old`, no letter cut at the top, the bottom or a side;
- right-to-left lines end at the right edge of the blue area, justified lines fill it, but not their last line;
- an underline is under its own line, as wide as the line, and as thick as in `old`.

These pictures use Android's own graphics code on the computer, not a device's GPU.

## 3. The same on a device, next to Chromium

The screen `app-text-drawn` has a right-to-left, an underlined, and a right-to-left underlined text. It has **no justified text: the
compiler refuses `text-align: justify` on native (`css-text-justify`)**, so step 2 is the only picture of one.

```sh
cd kit && pnpm install && pnpm build
export BAKE_HERMES_ARTIFACTS=<hermes with android> E2E_ANDROID_SERIAL=<serial of the leased device>
node tests/e2e/parity5/build.ts --targets web,android --variants app-text-drawn
(cd tests/e2e && PARITY5_ONLY=app-text-drawn-light-phone pnpm exec e2e run --config pipeline.android-legs.config.ts --grep "parity5 android")
```

Cells: `app-text-drawn-light-phone` (2x) and `app-text-drawn-light-phone-native` (the device's own scale). The pictures are in `.e2e/parity5/android/<cell>/`.

## 4. Time

The bench is `benchmarks/text-mount` on `keep/532-text-bench` at `17f63623a2f587a3c55d6f6e562db6eac9235728`, shared with #532. Its README has the commands.

| Kind | Row that decides for #1008 |
| --- | --- |
| `android-mount` | `text-wrapped-mount firstCommitMs` |
| `android-update` | `text-wrapped-update updateMs` |
| `android-scroll` | `text-wrapped-scroll mainCpuMs` |

- `OLD` against itself first, 12 pairs. Its last line gives the number of pairs. That number is written into #1008 before `NEW` runs, and both runs use it.
- The whole 95 % range has to be at +3 % or below.
- #532 has the same old side. One control serves both on the same device and boot, with the same number of pairs, one run right after the other. Copy `android-*-control.json` into a results folder of its own for #1008.
- `android-mount` ends before the first draw. The cost of drawing for the first time is in `android-scroll`, where each new
  row is drawn, and in `android-update`, where each changed text is. Time of the render thread is in none of the rows.
