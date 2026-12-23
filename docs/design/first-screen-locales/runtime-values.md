# Runtime values: the bake refuses them, the code holds the default

> **TL;DR** In a checked bake, a first render that reads a value the build cannot know fails with the file, line and value. The app draws a default and reads the real value after the first render, or sets `bake: false`.

Status: Accepted, partly built · Owner: gronxb · Date: 2026-12-12 · Type: decision

## Problem

A baked first screen that shows a guessed time, price or prop is wrong, and the device's first commit then differs from it.
This is server rendering's hydration rule: the build is the server, the device hydrates. Part of [first-screen-locales.md](../first-screen-locales.md).

## Decision

We will refuse the read at bake time and name both ways out: a default in the code (way 1) or `bake: false` (way 2).

| Refused in the first render | Recorded as |
|---|---|
| Time: `Date.now()`, `Date()`, `new Date()` without arguments, `performance.now()` | `Date.now()`, `new Date()` |
| Randomness: `Math.random()`, `crypto.getRandomValues()`, `crypto.randomUUID()` | the call |
| Locale (compared, see below): every `Intl` member except `Locale` and `getCanonicalLocales`, `toLocaleString` / `toLocaleDateString` / `toLocaleTimeString`, `localeCompare`, `toLocaleUpperCase` / `toLocaleLowerCase` | `Intl.NumberFormat`, the method |
| Host: `host.props`, a native member, `hasNative()`, `Reflect.ownKeys(native)`, `alert()` | `host.props.name`, `native.X.y` |
| Window: `Dimensions.get()` (and `useWindowDimensions()`), `PixelRatio.get()` / `getPixelSizeForLayoutSize()` / `roundToNearestPixel()`; not `StyleSheet.hairlineWidth` | `Dimensions.get('window')`, `PixelRatio.get()` |

Effects, events and timers do not run in the bake and may read anything.
Strong mode (`compiler.strong`) also traps props presence checks.

Two groups are compared, not refused at the read (`packages/cli/src/first-screen-samples.ts`), the same in every renderer:

- time and randomness read while a module loads;
- the build machine's language (the locale row) and time zone, wherever they are read. The time zone is read by `new Date()` with local calendar fields, date parsing without a zone and the local-time `Date` getters, setters and `toString()` methods.

The build evaluates the app again with other values, only when there was such a read. A different first screen is an error that names the read.

A control evaluation with the same values comes first. Code that only tests a condition, such as one date or one year, can go unnoticed.

A checked bake is `bake build --bake`, `bake package`, a native React build or Strong mode (`packages/core/cli/main.ts:93,214`, `packages/core/src/build.ts:2612-2630`).
Its layout preview (`previewCommit`, `packages/core/src/build.ts:405-449`) sets `__bakeBaking` and runs `packages/core/bake-prelude.js`.
A plain native build still writes `frame.baked` from an unchecked preview (`packages/core/src/build.ts:1314`, `1803-1810`).

Each read records its stack and returns a stand-in, so one bake finds every read; the render then throws `FirstScreenReads`.
The build maps each stack through the source map to the app's file, one error per place, locales listed once:

```text
src/Feed.tsrx:2:18: error: the first render reads Date.now() [en, ko]
    2 |   const posted = Date.now();
      |                  ^^^^^^^^^^
  in App > Feed
  fix: keep a default in state and set the real value in an effect, … ; or set bake: false in bake.config.ts (…) (first-screen-read).
```

`in App > Feed` lists the component frames on the stack at the read. Each kind's default and fix (`first-screen-report.ts` `fixFor`):

| Runtime value | Its default | The error's fix |
|---|---|---|
| A host prop | a root parameter default, `App({ userName = '' })` | take it as a parameter with a default |
| Async data (fetch, an async native member) | an Octane `@pending` branch (`<Suspense fallback>` in `.tsx`) | none of its own: the time row's second way (fetch is not trapped) |
| Time, randomness, Intl, a native member | a state's initial value set from an effect | `useState(…)` plus `useEffect`, or make it async with an `@pending` branch |
| The window size or pixel ratio | flex and percentages; a size in state set from an effect | lay out with flex, read the size after the first commit |
| The language | `locale()`, a bake per locale | none: it is known |

```tsx
export function App({ orderId = 0 }) @{
  const [now, setNow] = useState(null);
  useEffect(() => setNow(Date.now()), []);
  @if (now === null) { <p class="time">—</p> } @else { <p class="time">{format(now)}</p> }
}
```

| Rule | Detail | Where |
|---|---|---|
| Device first render | gets `{}`: the defaults; the host's props follow after the first commit as `root.render(App, props)`; `host.props` stays for effects and events; input taken before JS ran is replayed only when adoption made no view | `packages/core/host-runtime.js:1061-1102`, `native/rust/crates/bake-core/src/events.rs:35` |
| Root props check | a destructured key without a default fails at its line; a key read whole that no default covers fails at the read; renderer-internal reads are ignored | `packages/core/fail-closed.ts:1307` `rootPropParams`, `packages/core/src/build.ts:1336-1366` |
| `bake: false` | the app (its bundle) has no first screen; its first render gets the host's props; not props-checked; `screens` entries can set it per screen | `packages/core/cli/main.ts:209`, `packages/core/src/build-bundle.ts:391`, `packages/core/src/config.ts:137` |
| `bake: false` rejected | a native React screen and Strong mode always bake and check | `packages/core/src/build.ts:2612-2629` |
| Examples | `video` takes `src` as a parameter default; `brownfield-embed` sets `bake: false` (its screen is the host's `variant`) | `examples/video/src/App.tsrx:27`, `examples/brownfield-embed/bake.config.ts:5` |
| Mismatch | a first commit that differs from the first screen is the error `first-screen-mismatch` | no producer in this repo; `tests/fail-closed/fail-closed.test.ts:424-430` expects it |

One app is one bundle with one root (`bake build --root <app>`); the iOS Brownfield app's Octane tab has 27 such bundles (`node examples/brownfield-catalog.ts ios bundles --renderer octane`).

## Expected result

| # | Check | How | Expect | Seen |
|---|---|---|---|---|
| E1 | Traps record, stand in, and fail together; no prelude fails closed | `pnpm exec vitest run packages/core/first-screen.test.ts` | `5 passed` | ✅ 2026-12-12 |
| E2 | Error text, source line, locales, fix per kind, root props | `pnpm exec vitest run packages/core/first-screen-report.test.ts` | `5 passed` | ✅ 2026-12-12 |
| E3 | A real bake fails per read and bakes the fixed app | `pnpm exec vitest run packages/core/first-screen-bake.test.ts` | `5 passed` | ⏳ not runnable here: this worktree has no hermesc, and the bake tools need a cargo build (`5 failed`, `hermesc not found`) |
| E4 | Fixtures fail at their line with the value | `tests/fail-closed/fail-closed.test.ts:236-290` (`first-screen-*` apps) | each `the first render reads <value>` at `src/App.tsrx:<line>` | ⏳ the suite builds every fixture app |
| E5 | A plain native build runs the traps before it writes a frame | `packages/core/src/build.ts:1314` (traps), `1803-1810` (frame write) | both gated on `opts.bake` | ❌ 2026-12-12: traps need `opts.bake`; the frame is written whenever the preview committed a node |
