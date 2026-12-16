# Lazy chunk runtime: `__bn` primitives, host loaders, pre-Hermes taps

> **TL;DR** The JSI bridge evaluates a local chunk synchronously through a host `load_chunk` callback and exposes the baked tree by index. iOS, Android and GPUI load `chunks/*.hbc` from the bundle, and mobile hosts queue taps that arrive before Hermes and replay them after adoption.

Status: Done · Owner: gronxb · Date: 2026-12-12 · Type: reference

## Problem

A resumable shell must load code on the first tap, in the same turn, and patch baked views without a full hydration. Taps that land on Frame 0 before Hermes exists must not be lost. Part of [Resumable boot shell and lazy chunks](../resumable-lazy-chunks.md).

## Decision

The JSI primitives live in `native/jsi/bake_jsi.cpp` (C ABI: `bake_jsi_c.{h,cpp}`); `packages/core/signal/mock-host.js` mirrors them for build-time previews.

| Primitive | Behavior |
|---|---|
| `__bn.evalChunk(chunkId)` | Calls the host `load_chunk`, evaluates the buffer in the live runtime, and caches the ID: a second call returns at once. A failed evaluation is removed from the cache. Zero-copy when the host sets `out_release`; otherwise the bytes are copied. |
| chunk ID check | Before the host is called, it throws on: empty, over 256 chars, a leading or trailing `/`, an empty, `.` or `..` segment, or any char outside `A-Z a-z 0-9 . _ -` (so `\`). `/` separates segments. |
| `__bn.hasBakedTree()` | `true` iff the doc root has a baked child and `takeHydrationTree()` has not run. A shell that sees `false` wakes `app-main` at once. |
| `__bn.bakedNodeIndex(key)` | Builds, on first use, an index of baked nodes in `.baked` row (DFS pre-order) order; returns the row index for an event key, or `-1` if unknown or already hydrated. |
| `__bn.bakedNode(index)` | A borrowed handle (`is_root = true`, never released by JS) for that row, so `__bn.text`, `__bn.className` and `__bn.commit()` patch it. `null` out of range or after `takeHydrationTree()`, which clears the index. |

Host loaders, each with a `.js` fallback when the `.hbc` is missing:

| Host | Where | Loads from |
|---|---|---|
| iOS / Apple | `native/uikit/Sources/BakeNativeRootView.swift` (`host.onLoadChunk`), `BakeUIKitHost.swift` (`env.load_chunk`) | `bundleDirectory`, `Data(contentsOf:options: .mappedIfSafe)`; the `NSData` is kept until Hermes releases the buffer |
| Android | `BakeViewHost.loadChunk(chunkId)` in `native/android/bakenative/…/BakeViewHost.kt`; JNI `load_chunk` in `bake-host-android/src/host_jni.rs` (cached method ID) | `bundleDir`, else the APK `assets` prefix; rejects empty, `/…`, `..` and `\` IDs |
| Desktop GPUI | `gpui_load_chunk` in `bake-host-gpui/src/host.rs` | `bundle_dir`; hands Hermes a boxed slice and frees it in a release callback |

Pre-Hermes taps, iOS and Android (`BakeNativeRootView.swift`, `BakeNativeRootView.kt`). The rule is shared in `bake-core` `events.rs` (`pre_hermes_input`, `can_replay_pre_hermes`):

1. The rule applies while there is no runtime, Frame 0 is baked, hydration is not held and Hermes start is pending.
   It takes `press`, `click`, `input`, `beforeinput`, `change`, `keydown`, `keyup`, `submit`, `select`, `valuechange` and `isonchange`.
2. Each one wakes deferred Hermes at once (cancelling the vsync or decode wait). The first 64 are queued; later ones only wake.
3. After adoption, the queue replays FIFO only if `viewsCreatedOnAdopt == 0`, skipping nodes no longer live; otherwise it is dropped.

## Expected result

| # | Check | How | Expect | Seen |
|---|---|---|---|---|
| E1 | The chunk ID rule is fail-closed | `native/jsi/bake_jsi.cpp:75-95` (`isValidChunkId`), called at `:651` before `load_chunk` | the rules in the table above | ✅ 2026-12-12 read |
| E2 | Bad IDs throw, a chunk evaluates once, the release callback runs, baked handles clear on hydration | `cargo test --manifest-path native/rust/Cargo.toml --release -p bake-jsi --test hermes_tests hermes_eval_chunk` | `1 passed` | ⏳ needs a cargo build |
| E3 | The pre-Hermes rule: 11 events, 63 queued → queue, 64 → wake only, replay only at 0 new views | `cargo test --manifest-path native/rust/Cargo.toml -p bake-core pre_hermes` | `2 passed` | ⏳ needs a cargo build |
| E4 | Both mobile hosts call the shared rule | `git grep -n "pre_hermes\|PreHermes" native/uikit native/android` | Swift `bake_pre_hermes_input`, `bake_can_replay_pre_hermes`; Kotlin `nativePreHermesInput`, `nativeCanReplayPreHermes` | ✅ 2026-12-12 |
| E5 | The Apple host builds against the C ABI | `swift test` | exit 0 | ⏳ needs macOS |

## Risks

| Risk | Signal | Response |
|---|---|---|
| A tap replays onto a node an earlier replay removed | crash after a fast multi-tap during boot | hosts check node liveness per event (`isHandlerNodeLive` on iOS) |
| Adoption created views, so queued pointers are stale | `viewsCreatedOnAdopt != 0` | the queue is dropped, never replayed |
