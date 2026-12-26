# Pull to refresh on `ScrollView` and `List`

> **TL;DR** Two props, `refreshing` and `onRefresh`, and no other setting. Core owns every rule, a host owns only the finger and the spinner. A pull at the top sends one event, and the spinner stays only while the app says `refreshing`.

Status: Accepted · Owner: gronxb · Date: 2026-12-27 · Type: decision

## Problem

An app cannot offer pull to refresh today; the T3 Code port needs it on 17 screens (#1170).
Five hosts with rules of their own would disagree about when the event goes and when the spinner leaves.

## Decision

The app owns `refreshing`. A pull calls `onRefresh` once, and never while `refreshing` is true.
Every rule is a row of [cases.json](pull-to-refresh/cases.json), which each host's tests read.

| Rule | What holds |
|---|---|
| Start | the finger comes down while the box is at the top that the reader sees, and first moves down |
| Far enough | 128 px of finger, which moves the spinner 64 px |
| Moment | Android and web: the finger lets go. iOS: the moment the system chooses |
| Scrollers inside one another | the innermost one with `onRefresh` gets the pull, if it and all inside it are at their top |
| Second finger | ends a pull that has not sent its event |

**The answer.** Core reads `refreshing` after the updates that the handler makes before it returns, and tells the host.
If it is false, the spinner leaves.

So this handler hides the spinner and shows it again later, without a second event:

```ts
async function onRefresh() {
  await openDatabase(); // the spinner leaves here
  setRefreshing(true); // set it before the first await instead
}
```

**In a browser.** The spinner stands in a shadow tree of the scroller, so no child is added between the renderer's rows.

What is under the finger gets a `pointercancel` when the pull begins, so nothing is pressed.
Only a box with `onRefresh` listens to touches, and it gets `overscroll-behavior-y: contain` where the app left `auto`.

**Limits an app meets:**

- We add no words of our own. The browser's spinner is a busy `progressbar` with the scroller's `aria-label`.
- An app names the state in its own language, for example with a short text in the list's header.
- A mouse, a keyboard and a screen reader cannot pull. The app also needs a button.
- Our CSS subset has no `overscroll-behavior`. So an app cannot stop a pull from passing to the outer scroller.
- A browser scroller that once had one of the props keeps its shadow root.

Both props stay a build error on all five targets until every host has them. Order: core and web, iOS, Android, desktop spinner.

## Alternatives

| Option | Why not |
|---|---|
| Hide the spinner when a promise of `onRefresh` settles | the app's own state and the spinner could disagree, and loading without a pull has no spinner |
| `SwipeRefreshLayout` on Android | a 36 KB library and one more view around every scroller |
| Read the answer one microtask later on the web | an `await` on something finished would count on the web and not on native |
| Spinner as the first child of the scroller | the app's `:first-child` and `+` rules change during a pull |

## Expected result

| # | Check | How | Expect | Seen |
|---|---|---|---|---|
| E1 | Every change to the rules is noticed by a law | `pnpm exec oracle-gaps --package . --config vitest.oracle.config.ts --seed 20261226 --source packages/core/src/refresh-pull.js` | `oracle-gaps: done`, 0 gaps | ⏳ |
| E2 | The browser follows cases.json | `pnpm exec vitest run packages/core/src/web-refresh.test.ts` | `40 passed` | ⏳ |
| E3 | Real touches in Chromium, both renderers: nothing pressed or moved, rows stay in order | `pnpm exec vitest run tests/pull-to-refresh/web.test.ts` | `28 passed` | ⏳ |
| E4 | A native host hears every answer and nothing else | `cargo test --manifest-path native/rust/Cargo.toml -p bake-core --test refresh` | `5 passed` | ⏳ |
| E5 | Both props are refused in Octane and React on five targets | `pnpm exec vitest run octane-unused-props unsent-events` | 0 failed | ⏳ |
| E6 | iOS, Android, macOS and Windows draw the spinner | [cases.json](pull-to-refresh/cases.json) in each host's own tests | 0 failed, every row of `all` and of the host's group | ⏳ not built |

## Not doing

- A title, colours, sizes, an offset or a distance event: no screen of the port uses one. The browser's spinner is grey.
- `onRefresh` with `horizontal`: refused in the last pull request, with one message at build time and run time.

## Risks

| Risk | Signal | Response |
|---|---|---|
| iOS sends its event with the finger down | the app loads before the finger lets go | the shared law is only "at most one per pull"; check on a simulator before the iOS pull request |
| A sheet on Android also takes a pull at the top | the sheet moves instead of the spinner | one shared place decides, used by both |
