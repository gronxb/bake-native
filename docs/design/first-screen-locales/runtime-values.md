# Runtime values: the bake refuses them, the code holds the default

> **TL;DR** In a checked bake, a first render that reads a clock, random, `Intl` or host value fails. Reads while a module loads, and local time, fail only when they change the screen. The app draws a default first, or sets `bake: false`.

Status: Accepted, partly built · Owner: gronxb · Date: 2026-12-12 · Type: decision

## Problem

A baked first screen that shows a guessed time, price or prop is wrong, and the device's first commit then differs from it.
This is server rendering's hydration rule: the build is the server, the device hydrates. Part of [first-screen-locales.md](../first-screen-locales.md).

## Decision

We will refuse the read at bake time. Where a read alone proves nothing, we compare the screen. The error names both ways out: a default in the code (way 1) or `bake: false` (way 2).

| Refused in the first render | Recorded as |
|---|---|
| Time: `Date.now()`, `Date()`, `new Date()` without arguments, `performance.now()` | `Date.now()`, `new Date()` |
| Randomness: `Math.random()`, `crypto.getRandomValues()`, `crypto.randomUUID()` | the call |
| Locale: every `Intl` member except `Locale` and `getCanonicalLocales`, `toLocaleString` / `toLocaleDateString` / `toLocaleTimeString`, `localeCompare`, `toLocaleUpperCase` / `toLocaleLowerCase` | `Intl.NumberFormat`, the method |
| Host: `host.props`, a native member, `hasNative()`, `Reflect.ownKeys(native)`, `alert()` | `host.props.name`, `native.X.y` |
| Window: `Dimensions.get()` (and `useWindowDimensions()`), `PixelRatio.get()` / `getPixelSizeForLayoutSize()` / `roundToNearestPixel()`; not `StyleSheet.hairlineWidth` | `Dimensions.get('window')`, `PixelRatio.get()` |

Effects, events and timers do not run in the bake and may read anything.
Strong mode (`compiler.strong`) also traps props presence checks.

Two groups are compared, not refused at the read (`packages/cli/src/first-screen-samples.ts`), the same in every renderer:

- time, randomness and the language (the locale row) read while a module loads;
- the build machine's time zone, in a render too. It is read by `new Date()` with local calendar fields, date parsing without a zone and the local-time `Date` getters, setters and `toString()` methods.

The build evaluates the app again with other values, only when there was such a read. A different first screen is an error that names the read.

A control evaluation with the same values comes first. Two things can go unnoticed:

- code that only tests a condition, such as one date or one year;
- a value that changes only on a day with a clock change. The compared zones are UTC, −11:30 and +14:00, and none of them changes its clock.

A checked bake is `bake build --bake`, `bake package`, a native React build or Strong mode (`packages/cli/src/build.ts:509-526`).
Its layout preview (`previewCommit`, `packages/cli/src/build-preview.ts:23`) sets `__bakeBaking` and runs `packages/core/src/bake-prelude.js`.
A plain native build still writes `frame.baked` from an unchecked preview (`packages/cli/src/build-frames.ts:208`).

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
| Local time of a date | the same, or UTC | show it from an effect, or format it in UTC by hand (`ZONE_FIX`) |
| A value a package reads while it loads | a state's initial value | load the package with `import()` in an effect (`sourceLines`) |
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
| E1 | Traps record, stand in, and fail together; no prelude fails closed | `pnpm exec vitest run packages/core/src/first-screen.test.ts` | `15 passed` | ✅ 2026-12-23 |
| E2 | Error text, source line, locales, fix per kind, root props | `pnpm exec vitest run packages/cli/test/first-screen-report.test.ts` | `7 passed` | ✅ 2026-12-23 |
| E3 | A real bake fails per read and bakes the fixed app | `pnpm exec vitest run packages/cli/test/first-screen-bake.test.ts` | exit 0, no failed test | ⏳ needs hermesc and a cargo build |
| E4 | Fixtures fail at their line with the value | `tests/fail-closed/apps-first-screen.test.ts` (`first-screen-*` apps) | each `the first render reads <value>` at `src/App.tsrx:<line>` | ⏳ the suite builds every fixture app |
| E5 | A plain native build runs the traps before it writes a frame | `packages/cli/src/build-native.ts:380` (traps), `packages/cli/src/build-frames.ts:208` (frame write) | both gated on `opts.bake` | ❌ 2026-12-12: traps need `opts.bake`; the frame is written whenever the preview committed a node |
| E6 | Without a read nothing is evaluated again; only the read that changes the screen is named; a sample sees what a real zone changes | `pnpm exec vitest run packages/cli/test/first-screen-samples.test.ts` | `7 passed` | ✅ 2026-12-23 |
| E7 | React and Octane builds: a value read at load is refused when shown, not when hidden; same bytes for every build zone | `pnpm exec vitest run packages/cli/test/first-screen-load-reads.test.ts` | exit 0, no failed test | ⏳ real builds, run before the merge |
