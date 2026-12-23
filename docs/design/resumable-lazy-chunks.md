# Resumable boot shell and lazy `.hbc` chunks

> **TL;DR** Native builds split `import()` targets into `chunks/*.hbc`, evaluated synchronously on demand. `resumable` makes `app.hbc` a few-KiB shell that wakes the app after the baked frame (default) or on the first tap. Octane screens can answer that tap from one QRL chunk without hydrating.

Status: Done (Phase 1 + Phase 2) · Owner: gronxb · Date: 2026-12-12 · Type: explanation

## Problem

`frame.baked` (the binary first-screen snapshot) draws native views before Hermes boots, but the first touch still waited. Between Frame 0 and the first working tap (the dead-zone) three costs remained:

| Cost | Before |
|---|---|
| One IIFE `app.hbc` | runtime (`universal-core.js` ~280 KB, `signal-driver.js` ~138 KB, `batch-wire.js` ~51 KB), every screen and every `import()` target: 450 KiB to 10+ MiB |
| Eager hydration | Hermes evaluated all of `app.hbc` and adopted the full tree before the first interaction, although Frame 0 already had views and tap recognizers |
| Dropped taps | iOS and Android dropped taps on the baked screen while deferred Hermes startup had no runtime (`runtime == nil`) |

## Decision

We load the app in tiers; each tier runs only when the previous one cannot handle the input. No application code changes.

Unlike web Qwik, chunks are local files in the app bundle. Evaluating one is synchronous, with no async waterfall, in tens of microseconds to a few milliseconds.

| Tier | File | Runs when | Bench size or time |
|---|---|---|---|
| 0 | `frame.baked` | launch: native views and tap recognizers, 0 B JS | 0.63–0.87 ms (machine not recorded) |
| 1 | `app.hbc` (resumable shell) | Hermes boot; loads 0 chunks | 2.5–6.5 KiB |
| 2 | `chunks/qrl-screen[-<slug>]-<hash8>.hbc` | first tap on an Octane QRL screen: 1 `evalChunk`, patches baked nodes in place | ~1 KiB per screen |
| 3 | `chunks/<name>-<hash8>.hbc` | a dynamic `import()` or a route screen is reached | per module |
| 4 | `chunks/app-main-<hash8>.hbc` | a handler QRL cannot run, structural control flow, navigation, or no baked tree | the full app |

How to opt in:

- Lazy chunks: automatic in every non-HMR native build that has a dynamic `import()` or a split route screen.
- Resumable shell: `resumable` in `bake.config.ts` only. `true` (default) wakes 1 ms after the baked frame, `'interaction'` on the first input, `false` builds no shell. `bake build` has no flag.
- Phase 2 QRL: automatic for Octane screens the extractor can prove safe.

The parts, one page each:

| Page | Covers |
|---|---|
| [Runtime and hosts](resumable-lazy-chunks/runtime.md) | `__bn.evalChunk`, `__bn.hasBakedTree`, `__bn.bakedNodeIndex`, `__bn.bakedNode`; iOS, Android, GPUI chunk loaders; pre-Hermes tap capture and replay |
| [Bundler](resumable-lazy-chunks/bundler.md) | chunk splitting, the resumable shell, frame wake, route splitting, the `vendor` chunk, the Octane QRL extractor and escalation |
| [OTA](resumable-lazy-chunks/ota.md) | logical chunk IDs, zero-cascade deltas, reproducible builds, `frame.baked` pairing, the compat gate, staging |
| [Benchmarks](resumable-lazy-chunks/benchmarks.md) | before and after numbers for 9 arms and 5 twenty-screen arms |

## Expected result

| # | Check | How | Expect | Seen |
|---|---|---|---|---|
| E1 | A single-chunk app keeps one `app.hbc`; a lazy-module edit leaves `app-main` identical; the default shell wakes after 1 ms and `'interaction'` sets no timer | `node --input-type=module -e "import{splitNativeChunks as s}from'./packages/cli/src/native-chunks.ts';const e={isEntry:true,name:'app',fileName:'app.js',code:\"exports.go=()=>require('./chunks/f-x.js')\",moduleIds:[]},f=c=>({name:'feature',fileName:'chunks/f-x.js',code:c,moduleIds:[]}),a=s([e,f('1')],{resumable:true}),b=s([e,f('2')],{resumable:true}),i=s([e,f('1')],{resumable:true,wake:'interaction'});console.log(s([e]).chunkMap,a.chunkMap['app-main']===b.chunkMap['app-main'],a.chunkMap.feature===b.chunkMap.feature,a.js===b.js,a.extraChunks.some(c=>c.code.includes('require(\"feature\")')),a.js.includes('setTimeout(wake,1)'),i.js.includes('setTimeout'))"` | `undefined true false false true true false` | ✅ 2026-12-13 |
| E2 | `bake.config.ts` is the only switch | `node packages/cli/dist/bake.js build --help` (after `npx tsdown` in `packages/cli`) | lists `--root`, and no line contains `resumable` | ✅ 2026-12-13 |
| E3 | Lazy chunks, shells, QRL, escalation, frame wake, route split and OTA guarantees hold in Hermes | `pnpm exec vitest run packages/cli/test/lazy-chunks.test.ts packages/cli/test/first-screen-bake.test.ts` (needs `cargo` on PATH and `BAKE_HEADLESS=$PWD/native/rust/target/release/bake_headless`; `pnpm check` runs both) | 0 failed; 23 passed with `first-screen-bake` | ✅ 2026-12-13 |
| E4 | `__bn.evalChunk` is sync, idempotent, fail-closed, and the baked-node API hands off on `takeHydrationTree()` | `cargo test --manifest-path native/rust/Cargo.toml --release -p bake-jsi --test hermes_tests hermes_eval_chunk` | `1 passed` | ⏳ needs a cargo build |
| E5 | A GPUI click on a baked button evaluates only the QRL chunk | `cargo test --manifest-path native/rust/Cargo.toml --release -p bake-host-gpui --test gpui_host_tests gpui_resumable_qrl` | `1 passed`; app-main never evaluated | ⏳ needs a cargo build |
| E6 | The desktop parity end-to-end suite still passes | `cargo test --manifest-path native/rust/Cargo.toml --release -p bake-host-gpui --test desktop_parity_e2e` | 0 failed | ⏳ needs a cargo build |
| E7 | The repo gate: API snapshots (`native/native-public-api.txt`, `native/android/kotlin-public-api.txt`, `packages/core/public-api.txt`), changeset, rules, docs build, JS and native tests | `pnpm check` | exit 0 | ⏳ builds native code |
| E8 | All five targets build resumable; the original also reported a Chromium click-through matching Hermes, but no script for it is in the repo | `node packages/cli/dist/bake.js build --root <app whose bake.config.ts lists all 5 targets> --target web,ios,android,mac,windows --json` | `"ok":true` for all 5 targets | ⏳ needs hermesc, builds and a browser |

## Not doing

- Web targets: `resumable` changes native bundles only; web keeps its own bundling.
- Prefetching: chunks are local, so a waterfall cannot form.
