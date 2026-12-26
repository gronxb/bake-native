# A List keeps the row that the reader looks at in its place

> **TL;DR** When rows of a `List` change above the screen, the row the reader looks at stays, as in Chromium. JavaScript finds the changed rows, one rule in the Rust core picks the row, and the host moves its offset in the same frame.

Status: Draft · Owner: List lane · Date: 2026-12-26 · Type: decision

## Problem

A `List` only noticed rows that came before its first row. A chat with a fixed first row jumped with every older message. The web `List` kept no place at all with equal row heights.

## Decision

**The law** holds for every `List` with its own scroll area and every change of its data:

- Away from its start, one row keeps its place on the screen. It is the first visible row with a height, counted from the start, still in the data in order.
- At its start, the list stays there.

| List | Starts at | First visible row is counted from |
|---|---|---|
| plain, or `alignToEnd` | its first row, offset 0 | the top |
| `inverted` | its first row, at the bottom | the bottom |
| `stickyToBottom` | its last row, at the bottom | the bottom |

1. `listRowEdits` in `@bake-native/core` compares the old and the new rows up to the last one with a slot. It returns runs of `at, removed, added`.
2. The slot pool, which both renderers use, puts them in `data-bake-list-rows="number:at:removed:added:..."`. It keeps older changes, 64 runs in all: a host can see two at once.
3. `list_place.rs` in `bake-core` joins the changes that the view still lacks. It picks the row from the slots and the offset that the host reported.
4. Each host moves the measured heights with their rows, then its offset, before it draws. A new view starts at the newest change.
5. A new row has the estimate until it is measured. In a list that starts at its end, a measured row then moves the offset by the difference. A row cut by the lower edge, or below it, does not: an answer that streams stays in view.
6. Our own decision, not Chromium's: after the app scrolls a `stickyToBottom` list, its upper edge holds. That ends when the reader scrolls, or at the end of the list. It also ends when rows change between that edge and the kept row ([hold.json](list-place/hold.json)). An `inverted` list always holds the lower edge, where `scrollToIndex` puts the row.
7. `data-bake-scroll-index="number:index:animated:rows"` says in which rows the index counts. The core moves it with later rows of the same event.
8. A scroll to a row ends at that row, also when rows change height, come or go on the way. It is over when the rows in view are measured, the reader scrolls, or its row is gone.

The browser runs the same rule in `list-place.js`. [cases.json](list-place/cases.json) has Chromium's results for 59 changes, written by [measure.mjs](list-place/measure.mjs). Every engine is tested against both.

"At its end" has two definitions today: 0.5 px in the core, and 24 px (`STICKY_BOTTOM_THRESHOLD`) where a host pins a `stickyToBottom` list. A pinned list follows its end.

A row that leaves its order counts as removed and added. When no visible row stays, only the content limits the offset.

## Alternatives

| Option | Why not |
|---|---|
| `overflow-anchor` of the browser | Our rows are `position: absolute`, and Chromium keeps no place for those (measured) |
| A fixed first row with `overflow-anchor: none` | It helps from offset 1 on, not at offset 0 (measured) |
| Compare keys in Rust | The keys are JavaScript values, so each change would copy them all to the core |
| UIKit's own animated scroll on iOS | Its goal is fixed. Called again for each new height it starts at speed 0 every time. So [BakeListScrollGoal.swift](../../native/uikit/Sources/BakeListScrollGoal.swift) runs UIKit's curve and time with a goal that moves. A finger on the list ends it |
| Each host picks the row | Four copies of the rule. `prepend` was that, and each knew one case |

## Expected result

| # | Check | How | Expect | Seen |
|---|---|---|---|---|
| E1 | the web `List` is where Chromium is | `pnpm exec vitest run packages/core/src/list-place.test.ts packages/core/src/virtual-list-scroll-goal.test.ts` | all tests pass, 102 of them named `as Chromium` | ⏳ |
| E2 | the core picks Chromium's row, and the desktop list moves to it | `cargo test -p bake-core --test list_place`, `cargo test -p bake-host-gpui chromium_has_it` | all tests pass | ⏳ |
| E3 | the Android list is where Chromium is, API 28 and 34 | `gradlew :bakenative:testDebugUnitTest --tests '*BakeListPlaceTest' --tests '*ListScrollGoalTest'` | 0 failed | ⏳ |
| E4 | the iOS list is where Chromium is | `xcodebuild test` with `-only-testing:` for `BakeNativeKitTests/BakeListPlaceTests` and `BakeNativeKitTests/BakeListScrollGoalTests` | 0 failures | ⏳ |
| E5 | two changes in one event, a view that is made again, and no Java memory for a first look at a row | `ListRowsDeviceTest` on API 34 | `OK (4 tests)` | ⏳ |
| E6 | rows and offset change in one frame, a drag and a fling go on, and a scroll ends at its row | `pnpm e2e:<platform> list-place` | 12 passed, on iOS and Android 18 | ⏳ |
| E7 | a streaming last row costs little in Hermes | [cost.js](list-place/cost.js) | at most 0.1 ms at 1,000 rows and 0.5 ms at 10,000 | ⏳ |
| E8 | a search that hides every second row | [cost.js](list-place/cost.js) and `what_a_search_costs` in `bake-core` | together at most 2 ms at 1,000 rows | ⏳ |

## Not doing

- A `List` without `style` scrolls with the page, which has its own scroll anchoring.
- `overflow-anchor` as a style: issue 1160.

## Risks

| Risk | Signal | Response |
|---|---|---|
| An app relied on the jump at offset 0 | New rows at the top push the others down | The changeset names it as a breaking change |
| A row is inserted between the row of `scrollToIndex` and the lowest visible one of a `stickyToBottom` list, before the reader scrolls | The row of `scrollToIndex` moves up by the new row | A known limit: the core keeps the lowest visible row |
| `scrollToIndex` near the end, and rows come at the end in the same event | Rows of 100 px in a list of 265 px, 25 rows and one more: the web stops at 2235, native at 2335 | A known limit: the web scrolls before the rows come, native after. In a layout effect all five agree |
| Rule 8, the end: rows are higher than their estimate, and the app calls `scrollToEnd` without `stickyToBottom` on macOS or Windows | The list stops above its real end | A known limit until the follow-up: the desktop has no goal for the end |
| Rule 8, a row near the end: rows are only appended after a jump, before the heights are known, on iOS, macOS or Windows | The row does not go up to the top, on the web and Android it does | A known limit until the follow-up: the jump is over when the number of rows changes |
| The row of `scrollToIndex` leaves in the same event | The web shows the row before it at the top, native the row after it | The same limit and the same answer |
| A new row comes above the kept one and gets its real height | On Android `onScroll` fires twice in one frame, first with the estimate | Known: no frame is drawn between, so nothing moves on the screen |
| A change is missing, because later ones have more than 64 runs | The list keeps its offset, not its row | The core sees the gap in the numbers and takes every row for new. Keep more runs |
