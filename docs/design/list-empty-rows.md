# A row of a List that renders nothing is 0 high

> **TL;DR** A closed section takes no space in a `List`. Of its rows only a few have an element, and the core picks them so that every section can open again.

Status: Draft · Owner: List lane · Date: 2026-12-26 · Type: decision

## Problem

A row that renders nothing kept the estimated height on every target, so a closed section left a gap. With its real height of 0, all 3,000 rows of a section fit on the screen, and each would get an element. A native list has 24 slots for all rows.

## Decision

Rows of height 0 that follow each other are a **run**. A row without an element cannot say that it grew. So its height stays 0 until something tells the list, and then the row is **marked**: it is measured again.

| What happens | Marked |
|---|---|
| A row gets another item in the data | that row |
| A row of a run grows | the empty rows next to it |

These rows get an element, in this order ([empty-rows.json](list-place/empty-rows.json) has the cases):

1. One row of each run near the screen: a marked one if there is one, else the nearest one.
2. The other marked rows.
3. The rest, nearest run first, while there is room.

| Part | Where |
|---|---|
| The choice for iOS, Android, macOS and Windows | `list_empty_rows.rs` in `bake-core` |
| The same choice in the browser | `list-empty-rows.js` in `@bake-native/core` |
| Height 0 and the mark | the height index of each host |
| The rows that got another item | `data-bake-list-items="number:from:count:..."` from the slot pool |

JavaScript writes that attribute only after a host asked for it with a bind of slot `0xffff`. A host asks when an empty row has no slot. A list without empty rows does no work for them.

The rows above the screen follow the rule of [list-place.md](list-place.md). [zero.json](list-place/zero.json) has Chromium's results for 27 changes with rows of height 0.

## Alternatives

| Option | Why not |
|---|---|
| A height of 1 px | 3,000 closed rows leave a gap of 3,000 px |
| An element for every empty row | A native list has 24 slots, and the browser would hold 3,000 elements |
| Measure all rows after each change | It binds every row of the list |
| Each host picks the rows | Three copies of the rule |

## Expected result

| # | Check | How | Expect | Seen |
|---|---|---|---|---|
| E1 | closed sections in Chromium, React and Octane | `pnpm exec vitest run tests/style-order/list-empty-rows.test.ts` | 22 passed | ⏳ |
| E2 | the choice is the one in the table | `cargo test -p bake-core list_empty_rows`, `pnpm exec vitest run packages/core/src/list-empty-rows.test.ts` | all tests pass | ⏳ |
| E3 | the desktop list opens a row without a slot | `cargo test -p bake-host-gpui` | all tests pass | ⏳ |
| E4 | Android binds no more rows than it has slots | `gradlew :bakenative:testDebugUnitTest --tests '*ListEmptyRowsTest'` | 0 failed | ⏳ |
| E5 | iOS makes a cell for a row of height 0 | `xcodebuild test` with `-only-testing:BakeNativeKitTests/BakeListEmptyRowsTests` | 0 failures | ⏳ |
| E6 | sections open and close on five targets | `pnpm e2e:<platform> scenarios/list-sections` | 6 passed | ⏳ |

## Not doing

- More slots while the app runs. `initialCount` sets their number.
- Equal row heights (`itemHeight`). Such a list measures no row.

## Risks

| Risk | Signal | Response |
|---|---|---|
| In one run some rows grow by state outside of the data, and the row with the element does not | Those rows stay closed | A known limit, in the public docs: put that state in the item |
| More runs near the screen than free slots, on native | A section without a slot opens late | The public docs say what `initialCount` must cover |
