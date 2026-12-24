# First screens per locale, runtime values, and no layout shift

> **TL;DR** The build bakes one first screen per locale. A first render that reads a value the build cannot know fails the build at its line. Today native apps open in the user's language, but only the default locale is baked.

Status: Accepted, partly built · Owner: gronxb · Date: 2026-12-12 · Type: decision

## Problem

A baked first screen is drawn before JavaScript runs, so it must show the user's language and nothing the build cannot know.
When the first commit differs from the baked screen (other text, a date, a prop), adoption rewrites the views that differ and views move.
Commit 297b3a75d (2026-12-09, the Direct cutover) deleted the native locale pipeline: `bake-frame`, `bake-runtime`, `bake-document`.

## Decision

We will treat the build as the server and the device as the client that hydrates.
The bake renders the first commit, and the device's first render must equal it.

| Part | Rule | Page | Today |
|---|---|---|---|
| Locales | `locales` in `bake.config.ts`; one first screen per locale; hosts open the user's locale, never another language's | [locales.md](first-screen-locales/locales.md) | every target resolves it; native bakes `frame.baked` only, in `locales[0]`, and shows no first screen in another language |
| Runtime values | a first-render read of time, randomness, Intl, host props or native members fails the build at its line | [runtime-values.md](first-screen-locales/runtime-values.md) | built for `--bake`, `bake package`, native React and Strong; a plain native build writes `frame.baked` unchecked |
| Layout shift | first screen to first commit moves 0 px; the update that brings real values is measured | [layout-shift.md](first-screen-locales/layout-shift.md) | iOS debug `firstCommitShift` only |
| Native hosts | what each host passes to the core and which file it opens | [native-hosts.md](first-screen-locales/native-hosts.md) | languages, saved choice and direction are passed in; one file per locale is not baked yet |

The app's only API is `locale()`, `dir()`, `setLocale()` from `@bake-native/octane` and `locales` and `bake` in `bake.config.ts`.
Nothing in the source marks what to bake. The file contract is in [manifest.mdx](../content/docs/reference/manifest.mdx#locales-and-frames) and [baked.mdx](../content/docs/reference/baked.mdx); their host selection is the target, not today's behavior (E5).

## Alternatives

Exact (a separate engine, not in this repository) runs one plan of tables and bytecode on the device.
It carries every language's strings and CLDR data, and the host writes a `#locale` slot before boot.

| Option | Why not, or what we took |
|---|---|
| Exact: refuse ambient reads (`Date.now()`, `new Date()`, Intl without a timestamp) at bake time | taken: [runtime-values.md](first-screen-locales/runtime-values.md) |
| Exact: host passes insets, font size, scale, locale and time zone before the first layout | taken: [layout-shift.md](first-screen-locales/layout-shift.md) |
| Exact: web shift test (box diff plus a layout-shift observer) | taken: [layout-shift.md](first-screen-locales/layout-shift.md) |
| Exact: one plan with every locale's tables and a locale slot | later, once static host plans run on the device; we bake per locale |
| Exact: show the last known value per argument key | rejected for v0.1: shows stale values and keeps personal data at rest; the app's default shows instead |

## Expected result

| # | Check | How | Expect | Seen |
|---|---|---|---|---|
| E1 | Locale resolution and `setLocale` match the shared cases | `pnpm exec vitest run packages/core/locale.test.ts` | `6 passed` | ✅ 2026-12-12 |
| E2 | The bake traps and their error format | `pnpm exec vitest run packages/core/first-screen.test.ts packages/core/first-screen-report.test.ts` | `10 passed` | ✅ 2026-12-12 |
| E3 | A real `bake build --bake` fails on each read and bakes the fixed app | `pnpm exec vitest run packages/core/first-screen-bake.test.ts` | `5 passed` | ⏳ not runnable here: this worktree has no hermesc, and the bake tools need a cargo build (`5 failed`, `hermesc not found`) |
| E4 | Only Windows refuses a right-to-left locale | `packages/core/cli/config.ts:1234`, `native/rust/crates/bake-css/src/support.rs:214` | both `['windows']` | ✅ 2026-12-12 |
| E5 | A native build bakes one file per locale | [locales.md](first-screen-locales/locales.md) E3 | a `frame.<tag>.baked` write per further locale, `frames` filled | ❌ 2026-12-12: `build.ts:1943` writes `frame.baked` only; nothing sets `frames` |
| E6 | A plain native build runs the traps before it writes a frame | `packages/core/src/build.ts:1314` (traps), `1803-1810` (frame write) | both gated on `opts.bake` | ❌ 2026-12-12: traps need `opts.bake`; the frame is written whenever the preview committed a node |
| E7 | Locale and shift e2e gates on five targets | [layout-shift.md](first-screen-locales/layout-shift.md) | every gate passes | ❌ 2026-12-12: blocked; the macOS host `Parity5Mac` was removed (3fa257d7c), no host emits `settle_shift`, and only the iOS e2e app reports the adoption shift |

## Not doing

- `<Unknown>` or `<Baked>` components, slots, `sample` or `reserve`, `bake.samples`, `bake.exclude` globs, `'use bake'` directives, export markers.
- Partial baking: no slot or unbaked part of a screen; every first screen is a whole first commit. Adoption itself reuses views per node (`packages/core/signal/adoption.js`).
- Showing a last known value. The refusal, defaults in the code and `bake: false` cover what these were for.

## Risks

| Risk | Signal | Response |
|---|---|---|
| A plain native build bakes the build machine's values | E6 ❌ | run the traps whenever a frame is written (`packages/core/src/build.ts:1314`, `1803-1810`) |
| Native users see the default language's first screen | E5 ❌; `locale()` on a device is `locales[0]` | rebuild per-locale baking and host selection ([native-hosts.md](first-screen-locales/native-hosts.md)) |
| e2e files still name `app.ko.baked` | `tests/e2e/locales/*.e2e.ts`, `tests/fail-closed/fail-closed.test.ts:382` | rename with the rebuild; `packages/core/bundle-files.ts:144-146` also expects `app.<tag>.baked` |
