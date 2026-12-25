# A List keeps the row that the reader looks at in its place

> **TL;DR** When rows of a `List` change above the screen, the row the reader looks at stays, as in Chromium. JavaScript finds the changed rows, one rule in the Rust core picks the row, and the host moves its offset in the same frame.

Status: Draft · Owner: List lane · Date: 2026-12-26 · Type: decision

## Problem

A `List` only noticed rows that came before its first row. A chat with a fixed first row jumped by the height of every older message. The web `List` kept no place at all with equal row heights.

A scroll box in Chromium keeps the reader's place in all of these cases.

## Decision

**The law** holds for every `List` with its own scroll area and every change of its data:

- Away from its start, one row keeps its place on the screen. It is the first visible row, counted from the start, that is still in the data in its order.
- At its start, the list stays there.

| List | Starts at | First visible row is counted from |
|---|---|---|
| plain, or `alignToEnd` | its first row, offset 0 | the top |
| `inverted` | its first row, at the bottom | the bottom |
| `stickyToBottom` | its last row, at the bottom | the bottom |

1. `listRowEdits` in `@bake-native/core` compares the old and the new rows up to the last one with a slot. It returns runs of `at, removed, added`.
2. The slot pool, which both renderers use, puts them in `data-bake-list-rows="number:at:removed:added:..."`. It also holds older changes, 64 runs in all, because a host can see two in one frame.
3. `list_place.rs` in `bake-core` joins the changes that the view still lacks. It picks the row from the slots and the offset that the host reported.
4. Each host moves the measured heights with their rows, then its offset, before it draws. A new view starts at the newest change.
5. A new row has the estimate until it is measured. In a list that starts at its end, every measured row whose lower edge is in view or above moves the offset by the difference. A row cut by the lower edge does not, so an answer that streams stays under the reader's eyes.
6. Our own decision, not Chromium's: after the app scrolls a `stickyToBottom` list, its upper edge holds, also when rows change. That ends when the reader scrolls or the list is at its end. An `inverted` list always holds the lower edge, where `scrollToIndex` puts the row. Each host keeps this next to its offset, and no call into JavaScript is needed.
7. `data-bake-scroll-index="number:index:animated:rows"` says after which change of rows the index counts. A host can see a scroll and later rows at once. The core then moves the index with the rows, so an animated scroll still ends at its row.

The browser runs the same rule in `list-place.js`. Chromium's results for 59 changes are in [cases.json](list-place/cases.json), written by [measure.mjs](list-place/measure.mjs), and every engine is tested against them.

"At its end" has two definitions today: 0.5 px in the core, and 24 px (`STICKY_BOTTOM_THRESHOLD`) where a host pins a `stickyToBottom` list. A pinned list follows its end, whatever the core says.

A row that leaves its order counts as removed and added. When no visible row stays, only the content limits the offset.

## Alternatives

| Option | Why not |
|---|---|
| `overflow-anchor` of the browser | Our rows are `position: absolute`, and Chromium keeps no place for those (measured) |
| A fixed first row with `overflow-anchor: none` | It helps from offset 1 on, not at offset 0 (measured) |
| Compare keys in Rust | The keys are JavaScript values, so each change would copy them all to the core |
| Each host picks the row | Four copies of the rule. `prepend` was that, and each knew one case |

## Expected result

| # | Check | How | Expect | Seen |
|---|---|---|---|---|
| E1 | the web `List` is where Chromium is | `pnpm exec vitest run packages/core/src/list-place.test.ts` | all tests pass, 59 of them named `as Chromium` | ⏳ |
| E2 | the core picks Chromium's row, and the desktop list moves to it | `cargo test -p bake-core --test list_place`, `cargo test -p bake-host-gpui chromium_has_it` | all tests pass | ⏳ |
| E3 | the Android list is where Chromium is, API 28 and 34 | `gradlew :bakenative:testDebugUnitTest --tests '*BakeListPlaceTest'` | 0 failed | ⏳ |
| E4 | the iOS list is where Chromium is | `xcodebuild test` with `-only-testing:BakeNativeKitTests/BakeListPlaceTests` | 0 failures | ⏳ |
| E5 | two changes in one event, a view that is made again, and no Java memory for a first look at a row | `ListRowsDeviceTest` on API 34 | `OK (3 tests)` | ⏳ |
| E6 | rows and offset change in one frame, and a drag and a fling go on | `pnpm e2e:<platform> list-place` | 4 passed, on iOS and Android 8 | ⏳ |
| E7 | a streaming last row costs little in Hermes | [cost.js](list-place/cost.js) | at most 0.1 ms at 1,000 rows and 0.5 ms at 10,000 | ⏳ |
| E8 | a search that hides every second row | [cost.js](list-place/cost.js) and `what_a_search_costs` in `bake-core` | together at most 2 ms at 1,000 rows | ⏳ |

## Not doing

- A `List` without `style` scrolls with the page, which has its own scroll anchoring. It is not part of this law.
- `overflow-anchor` as a style. It belongs to the list of CSS properties in issue 1160.

## Risks

| Risk | Signal | Response |
|---|---|---|
| An app relied on the jump at offset 0 | New rows at the top push the others down | The changeset names it as a breaking change |
| A change is missing, because later ones have more than 64 runs | The list keeps its offset, not its row | The core sees the gap in the numbers and takes every row for new. Keep more runs |
