# #441: list for the Mac mini, after the Windows slot

The Windows slot is green and both bench branches are pushed. Start on COORD's word. If the fix changes later, the SHAs marked (*) change.

| What | SHA |
|---|---|
| Code under test (*) | `41787846a9b1658092d1a78c7ed7c4a02ea58990`, inside `test/441-parts-fix-3` |
| Bench base, `test/441-parts-base-3` | `7d9288a60fde093081d99a0f64ff67ce2e4eaec2` (main `7a28dde29` + bench) |
| Bench head, `test/441-parts-fix-3` (*) | `294176cbb0581370182d6abddc908a9cccd64f61` |
| Row script and this list | head of `test/441-parts-script`; the scripts are those of `37d66ba1efd7729d58d93e756fb58bd00662f1da` |

## 1. UIKit tests
```sh
cd /Volumes/SSD_2TB/.tmp/pr-441/run-133ea1c4/full
HEAD=41787846a9b1658092d1a78c7ed7c4a02ea58990
git clone -q -b test/441-parts-fix-3 https://github.com/gronxb/bake-native.git ui && git -C ui checkout -q --detach $HEAD
cd ui   # Hermes artifacts as in your last Swift run (BAKE_HERMES_ARTIFACTS); DEVICE = the simulator's id
BAKE_RUST_SLICES=ios-sim sh tools/build-rust-apple.sh
xct() { xcodebuild test -scheme BakeNativeKitTests -destination "platform=iOS Simulator,id=$DEVICE" "$@"; }
NEW="-only-testing:BakeNativeKitTests/BakePaintSpanTests/testInlineItemsAreReadInTheOrderTheCoreWrites -only-testing:BakeNativeKitTests/BakeInlinePaintTests/testTextCallbacksGetEachArgumentInItsOwnPlace"
xct $NEW      # expected: 2 run, 2 pass
xct           # expected: all pass; send the count
```
Then show that each new test can fail. One edit at a time, undo it after the run:
```sh
# a) the reader swaps ascent and descent: testInlineItemsAreRead... must be red
perl -pi -e 's/ascent: Float\(bitPattern: p\.1\)/ascent: Float(bitPattern: p.2)/; s/descent: Float\(bitPattern: p\.2\)/descent: Float(bitPattern: p.1)/' native/uikit/Sources/BakeInlinePaint.swift
git diff --stat; xct $NEW; git checkout -q -- native/uikit
# b) the core swaps italic and numeric: testTextCallbacks... must be red
perl -pi -e 's/weight, italic\.into\(\), numeric, &mut width/weight, numeric, italic.into(), &mut width/' native/rust/crates/bake-abi/src/native_host_ops.rs
git diff --stat; BAKE_RUST_SLICES=ios-sim sh tools/build-rust-apple.sh; xct $NEW; git checkout -q -- native/rust
git status --short   # must be empty
```
Neither test has been compiled yet. A compile error is mine: send it as it is.

## 2. Android, parts bench, 40 pairs
```sh
cd /Volumes/SSD_2TB/.tmp/pr-441/run-133ea1c4/full
rm -rf p-base p-head p-script   # your clones of the old bench branches
git clone -q -b test/441-parts-base-3 https://github.com/gronxb/bake-native.git p-base
git clone -q -b test/441-parts-fix-3  https://github.com/gronxb/bake-native.git p-head
git clone -q -b test/441-parts-script --depth 1 https://github.com/gronxb/bake-native.git p-script
git -C p-base rev-parse HEAD; git -C p-head rev-parse HEAD   # compare with the table
for x in base head; do sh android.sh p-$x; done
# lease and install both apps as before
cp p-script/parts-rows*.mjs . && node --test parts-rows.test.mjs   # 9 pass
node parts-rows.mjs arun5.sh base,base 40 1200 && node parts-rows.mjs arun5.sh base,head 40 1200
for x in base head; do adb pull /sdcard/Android/data/com.bakenative.demo.$x/files pics-$x; done
```
A failed app start ends the run. Start that run again from pair 1 and do not join runs. Send both tables whole.

Audit's rule, fixed before the numbers:
- A control row wider than 3 points: no answer for that row.
- `plain` and every row without a pill: at most 3%, and not one byte more than base.
- `boxes`: `frame` (commit + first draw) at most +3%, `redraw` at most +3%, commit bytes at most base. `total` is shown with its range. Above 3% it goes to Audit with the split by part.

## 3. Android, full row set
`apply.mjs` (`5c479c9f…`) and `rows.mjs` (`3b14a0eb…`) are the ones you have. `apply.mjs` still applies to both commits (checked on the PC, not compiled).
```sh
SHA=41787846a9b1658092d1a78c7ed7c4a02ea58990
git -C b status --short; git -C c status --short   # only old bench edits? then:
git -C b fetch -q https://github.com/gronxb/bake-native.git test/441-parts-base-3
git -C c fetch -q https://github.com/gronxb/bake-native.git test/441-parts-fix-3
git -C b checkout -f 7a28dde29a4473e3aa2d9f4591c3193f302a3423; git -C c checkout -f $SHA
node apply.mjs b base && node apply.mjs c head
for x in b c; do sh android.sh $x; done
# install b.apk and c.apk as before; one smoke run of each, then the pairs
sh arun5.sh base 3000; sh arun5.sh head 3000
node rows.mjs arun5.sh base,base 40 && node rows.mjs arun5.sh base,head 40
```
The apps have the same ids as in part 2, so finish part 2 before you install these. Send both tables and the last line (`mixed, same text, all JNI calls/runs per commit`): its two sides must be equal.

Order: 1 can run beside the builds of 2 and 3, but not beside a timed run.
