# Pull to refresh on `ScrollView` and `List`

> **TL;DR** Two props, `refreshing` and `onRefresh`, and no other setting. A pull at the top sends at most one event, and the spinner stays only while the app says `refreshing`. One table of cases binds every host. Desktop has the spinner but no pull.

Status: Accepted · Owner: gronxb · Date: 2026-12-27 · Type: decision

## Problem

An app cannot offer pull to refresh today; the T3 Code port needs it on 17 screens (#1170).
Five hosts with rules of their own would disagree about when the event goes and when the spinner leaves.

## Decision

The app owns `refreshing`. A pull at the top asks the app once, never while `refreshing` is true, and the app's answer decides.

Every rule is a row of [cases.json](pull-to-refresh/cases.json). The browser's tests read it now; the Swift and Kotlin tests will.

| Part | Who has it | Why there |
|---|---|---|
| The answer to an event | core JS, on every target | only it knows when the handler's commit is done |
| The pull in a browser | core JS, `refresh-pull.js` | the page gets the touches |
| The pull on iOS and Android | the host, against cases.json | the system's scroller owns the touch: `UIRefreshControl` decides by itself, and Android must take the touch before its scroller does |
| macOS and Windows | the spinner only; nothing pulls there | a mouse has no pull |

| Rule | What holds |
|---|---|
| Start | Android and web: the finger comes down while the box is at the top that the reader sees, and first moves down. iOS: any touch that pulls the content far enough |
| Far enough | Android and web: 128 px of finger, which moves the spinner 64 px. iOS: the system decides |
| Moment | Android and web: the finger lets go. iOS: the moment the system chooses |
| Scrollers inside one another | the innermost one with `onRefresh` gets the pull, if it and all inside it are at their top |
| Second finger on the same scroller | Android and web: ends a pull that has not sent its event. iOS: the system decides; after the event it changes nothing |

**The answer.** Core reads `refreshing` after the updates that the handler makes before it returns, and tells the host.
If it is false, the spinner leaves.

So this handler hides the spinner and shows it again later, without a second event:

```ts
async function onRefresh() {
  await openDatabase(); // the spinner leaves here
  setRefreshing(true); // set it before the first await instead
}
```

**On iOS** the system's own `UIRefreshControl` pulls. Measured on iOS 26.5 with a real finger:

| Case | What iOS does | What our host does |
|---|---|---|
| The pull | content follows the finger 1:1 after 10 pt, slower from 60; one event near 79, finger still down | checks no number: one event well past 79, none at 60 |
| The touch began 50 below the top, or first moved up or sideways | sends the event too | lets it (rows `i`) |
| `endRefreshing()` with the finger down | no second event in this touch | nothing |
| `beginRefreshing()` without a finger | adds 60 to the top inset and leaves the content, so the spinner is out of sight | moves the content by the control's height, then begins; only at the top with no finger down (`revealsOnIos`) |

| While it refreshes: the control's room | Rule | Test |
|---|---|---|
| What JavaScript reads | the rule our boxes have for a bounce: a `ScrollView` reports UIKit's offset, so -60 while the spinner stands there; a `List` reports 0 above its start. A position, a scroll range, `scrollIntoView` and a sticky offset never count the room | offset, `scroll` event and range at rest while loading, in both |
| Keyboard, bars and safe area | the system adds and removes the room; our code changes one side of the present inset and never writes back an older one | the keyboard opens while it loads, then `refreshing` goes false: inset 0 |
| `refreshing` false, true, false in one commit, or before the view is in a window | the host begins only in a window, with a size, and if `refreshing` is still true then | no spinner, inset 0, content at 0 |

**In a browser.** The spinner stands in a shadow tree of the scroller, so no child is added between the renderer's rows.

What is under the finger gets a `pointercancel` when the pull begins, and then no `pointermove` or `pointerup` of that finger.
So a pull presses nothing. When the finger lifts, `pointerout` and `pointerleave` still come.

Only a box with `onRefresh` listens to touches, and it gets `overscroll-behavior-y: contain` where the app left `auto`.

**Limits an app meets:**

- We add no words of our own. The browser's spinner is a busy `progressbar` with the scroller's `aria-label`.
- An app names the state in its own language, for example with a short text in the list's header.
- The spinner has the CSS `color` of the scroller. On the other four targets this comes with their pull requests.
- A mouse, a keyboard and a screen reader cannot pull, and macOS and Windows never call `onRefresh`. The app also needs a button.
- A `List` without a `style` does not scroll by itself, so both props do nothing there. The last pull request makes that an error.
- Our CSS subset has no `overscroll-behavior`: writing it is an error. So an app cannot stop a pull from passing to the outer scroller.
- A browser scroller that once had one of the props keeps its shadow root.

Both props stay a build error on all five targets until every host has them. Order: core and web, iOS, Android, desktop spinner.

## Alternatives

| Option | Why not |
|---|---|
| Hide the spinner when a promise of `onRefresh` settles | the app's own state and the spinner could disagree, and loading without a pull has no spinner |
| `SwipeRefreshLayout` on Android | one more library in every app, and one more view around every scroller |
| Read the answer one microtask later on the web | an `await` on something finished would count on the web and not on native |
| Spinner as the first child of the scroller | the app's `:first-child` and `+` rules change during a pull |

## Expected result

| # | Check | How | Expect | Seen |
|---|---|---|---|---|
| E1 | Every change to the rules is noticed by a law | `pnpm exec oracle-gaps --package . --config vitest.oracle.config.ts --seed 20261226 --source packages/core/src/refresh-pull.js` | `oracle-gaps: done`, 0 gaps | ✅ 2026-12-27 |
| E2 | The browser follows cases.json | `pnpm exec vitest run packages/core/src/web-refresh.test.ts` | `41 passed` | ✅ 2026-12-27 |
| E3 | Real touches in Chromium, both renderers: nothing pressed or moved, rows stay in order | `pnpm exec vitest run tests/pull-to-refresh/web.test.ts` | `34 passed` | ✅ 2026-12-27 |
| E4 | A native host hears every answer and nothing else | `cargo test --manifest-path native/rust/Cargo.toml -p bake-core --test refresh` | `5 passed` | ✅ 2026-12-27 |
| E5 | On native, the answer is what the handler set before it returned, in both renderers | `pnpm exec vitest run packages/react/src/pull-refresh.native.test.ts packages/octane/src/pull-refresh.native.test.ts` | `26 passed` | ✅ 2026-12-27 |
| E6 | Both props are refused in both renderers on five targets | `pnpm exec vitest run packages/compiler/test/octane-unused-props.test.ts packages/react/compiler/unsent-events.test.ts` | `10 passed` | ✅ 2026-12-27 |
| E7 | iOS, Android, macOS and Windows draw the spinner | [cases.json](pull-to-refresh/cases.json) in each host's own tests | iOS and Android pass `all`, their group, `nested` and `place`; macOS and Windows pass `place` and the rows without a touch: 5, 14, 16, d, and 17 while it loads; each draws it in the scroller's `color` | ⏳ not built |

## Not doing

- A title, colours, sizes, an offset or a distance event: no screen of the port uses one.
- `onRefresh` with `horizontal`: refused in the last pull request, with one message at build time and run time.

## Risks

| Risk | Signal | Response |
|---|---|---|
| Another iOS version moves the control in another way; only 26.5 is measured, and no second finger | the Swift tests fail there, or the content stands at the wrong place after loading | measure that version with the same screen; the tests name one event and the end state, no distance |
| With its event iOS moves the content by about 20 pt and back | rows jump for a moment under the finger | the system's own movement; leave it |
| A sheet on Android also takes a pull at the top | the sheet moves instead of the spinner | one shared place decides, used by both |
