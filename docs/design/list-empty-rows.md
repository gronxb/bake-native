# A row of a List that renders nothing is 0 high

> **TL;DR** A closed section takes no space in a `List`. Each closed section near the screen keeps one row with an element, which sees that the section opens. A native list asks JavaScript for the slots that this needs.

Status: Draft · Owner: List lane · Date: 2026-12-26 · Type: decision

## Problem

A row that renders nothing kept the estimated height on every target, so a closed section left a gap. With its real height of 0, all 3,000 rows of a section fit on the screen, and each would get an element. A native list starts with 24 slots for all rows.

## Decision

Rows of height 0 that follow each other are a **run**. A row without an element cannot say that it grew. So its height stays 0 until something tells the list, and then the row is **marked**: it is measured again.

| What happens | Marked |
|---|---|
| A row gets another item in the data: its key has another item than before | that row |
| A row of a run grows | the other empty rows of that run |

Empty rows get an element in this order ([empty-rows.json](list-place/empty-rows.json) has the cases):

1. One row of each run near the screen: a marked one if there is one, else the nearest one.
2. The other marked rows.
3. The rest, nearest run first.

| Target | How many empty rows get an element |
|---|---|
| web | `initialCount`, and more when there are more runs |
| native | at most the slots that the rows with a height leave free. On iOS and Android it is one per run while no run is inside the screen and no row is marked |

| Part | Where |
|---|---|
| The choice for iOS, Android, macOS and Windows, and which runs are near the screen | `list_empty_rows.rs` in `bake-core` |
| Which rows lack a slot, and which new slots a list asks for | `list_slot_need.rs` in `bake-core` |
| The same choice in the browser, and its marks | `list-empty-rows.js` in `@bake-native/core` |
| Height 0 and the mark | the height index of each native host |
| The rows that got another item | `data-bake-list-changed="number:from:count:..."` from the slot pool |

Once an empty row has no slot, a host asks for that attribute. It binds slot 65535, `LIST_ASKS_FOR_ITEMS` in the generated schema, so `initialCount` must be lower.

It asks again after JavaScript took over a baked first screen, and ends that when the list has no empty row. In between, JavaScript compares the items of each new `data`.

On native, a row with a height on the screen gets a slot before an empty one.

A row on the screen, or a run near it, can lack a slot. Then the host binds new slots to these rows, the last one first.

The slot pool makes that many and a quarter more, never fewer again.

The host asks for a need once, only when every row with a slot has its height. So 10,000 rows of height 0 get no slot each: the 24 slots look at them in turn.

The slots are bounded: a row with a height on the screen and a run near it need one each. The quarter comes on top, and `initialCount` is the least. On macOS and Windows, two rows past each edge count.

A row not measured yet counts by `estimatedItemHeight`. An estimate of 10 for rows of 100 gives too many slots, and they stay.

iOS and Android count the runs near the screen only when a run is inside it or a row is marked.

The rows above the screen follow the rule of [list-place.md](list-place.md). [zero.json](list-place/zero.json) has Chromium's results for 30 changes with rows of height 0. The tests E1 to E4 of that page read it for every engine.

Chromium never keeps the place of an empty row. The row that stays is the first visible one with a height.

## Alternatives

| Option | Why not |
|---|---|
| A height of 1 px | 3,000 closed rows leave a gap of 3,000 px |
| An element for every empty row | A native list would need 3,000 slots, and the browser would hold 3,000 elements |
| Measure all rows after each change | It binds every row of the list |
| Each host picks the rows | Three copies of the rule |

## Expected result

| # | Check | How | Expect | Seen |
|---|---|---|---|---|
| E1 | closed sections in Chromium, React and Octane | `pnpm exec vitest run tests/style-order/list-empty-rows.test.ts` | 22 passed | ⏳ |
| E2 | the choice is the one in the table | in `native/rust`: `cargo test -p bake-core list_empty_rows`; at the root: `pnpm exec vitest run packages/core/src/list-empty-rows.test.ts` | 3 passed; 15 passed | ⏳ |
| E3 | the rows that lack a slot are those of [slot-need.json](list-place/slot-need.json) | in `native/rust`: `cargo test -p bake-core list_slot_need` | 5 passed | ⏳ |
| E4 | the desktop list opens a row without a slot | in `native/rust`: `cargo test -p bake-host-gpui` | all tests pass | ⏳ |
| E5 | Android gives each row in view a slot, and a visible row keeps its own | in `native/android`: `gradlew :bakenative:testDebugUnitTest --tests '*ListEmptyRowsTest' --tests '*ListGrowingSlotsTest' --tests '*ListSlot*Test' --tests '*SlotNeedTest'` | 0 failed | ⏳ |
| E6 | iOS makes a cell for a row of height 0, and gives each row in view a slot | `xcodebuild test` with `-only-testing:BakeNativeKitTests/BakeListEmptyRowsTests -only-testing:BakeNativeKitTests/BakeListGrowingSlotsTests -only-testing:BakeNativeKitTests/BakeListSlotNeedTests` | 0 failures | ⏳ |
| E7 | the slot pool grows when a host asks, React and Octane | `pnpm exec vitest run packages/core/src/list-slot-growth.test.ts packages/react/src/list-growth.test.ts packages/octane/src/list-growth.test.ts` | 26 passed | ⏳ |
| E8 | sections open and close on five targets | `pnpm e2e:<platform> scenarios/list-sections` | 6 passed | ⏳ |

## Not doing

- Fewer slots again. A list that was large once can be large again.
- Equal row heights (`itemHeight`). Such a list measures no row.

## Risks

| Risk | Signal | Response |
|---|---|---|
| In one run some rows grow by state outside of the data, and the row with the element does not | Those rows stay closed | A known limit, in the public docs: put that state in the item |
| JavaScript is slow when a native list asks for slots | Rows on the screen stay blank until it renders | The rows that have a slot keep it. An app whose first screen shows more than 24 rows sets `initialCount` |
| A list that needs more than 65,534 slots | The rows after that have none | A known limit: slot 65535 has its own meaning |
