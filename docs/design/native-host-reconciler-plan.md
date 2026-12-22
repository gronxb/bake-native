# Zero-hop NativeHostConfig and Lynx/RN host reconciler rewrite

> **TL;DR** Unify iOS, Android, macOS, and Windows hosts behind zero-hop `NativeHostConfig`, `#![forbid(unsafe_code)]` services, 14 primitives, and a Lynx-breadth W3C CSS subset. PR #235 closes all 15 `04e8435e6` full-run failures via `fd4d0a0f4` delta specs (66/66, `retries=0`) and 19/19 `pnpm check`.

Status: Accepted · Owner: BakeNative Core · Date: 2026-12-20 · Type: decision

## Problem

Three native hosts totaled 109,286 non-test LOC on `origin/main` (`f01f2bc65`). They duplicated prefetch, text caches, timers, geometry, and browser-HTML bridges (`apple_extras`, IFC, tables). Supporting 78 HTML tags multiplied cross-host maintenance without helping mobile apps.

## Decision

Unify native hosts behind `bake-host::NativeHostConfig`, safe Rust `bake-services`, generic `Doc<H>`, and 14 primitives (`0..13`; `FlatList` removed, `List`/`SectionList` kept). Ship a Lynx-breadth W3C CSS subset (277 properties; 11,213 WPT cases verified at `7f98b594f`, 11,216 total fixtures at `fd4d0a0f4`, 0 stale xfails).

1. Preserve every 0-hop path: JSI writes `bake_node*`, 14-bit dirty masks skip clean subtrees, `ViewRef` bypasses layout, fixed-box `<Text>` skips layout, and `.baked` loads directly.
2. Dispatch statically for GPUI/`MockHostConfig`, via `CHostVTable` on iOS, and via one `on_commit_end()` JNI flush on Android (`0 B/commit`).
3. Keep 3 W3C UA declarations on `<View>` (`display: flex; flex-direction: column; box-sizing: border-box`) and isolate RN overrides to `reactNativeCompat: true`.
4. Re-baseline host LOC from ~21k to 104,039 (−5,247 LOC, 0 host ratchets, all files ≤800 lines). See [remaining-host-loc.md](native-host-reconciler-plan/remaining-host-loc.md) for all 153 ≥300-line rows and the runnable counting command.

### Certification ledger (full run `04e8435e6`, final head `fd4d0a0f4`, retries=0)

All 15 `04e8435e6` full-run failures (4 Windows, 1 macOS, 9 iOS, 1 Android) pass in the `fd4d0a0f4` delta specs below (paths under `tests/e2e/`).

| Platform | Full (`04e8435e6`) | Delta (`fd4d0a0f4`) | Exact delta specs (all PASS, retries=0) |
|---|---|---|---|
| Web | 293/293 PASS | 7/7 PASS | `scenarios/drag-card/{drag-card,gestures}.e2e.ts`, `scenarios/shadcn/invite-dialog.e2e.ts` |
| Windows GPUI | 257/261 (8/8 parity) | 15/15 PASS | `platform/a11y-overlays/keyboard-a11y.e2e.ts`, `platform/catalog/stress-views-touch.e2e.ts`, `scenarios/catalog/stress-views.e2e.ts`, `scenarios/drag-card/{drag-card,gestures}.e2e.ts`, `scenarios/shadcn/invite-dialog.e2e.ts` |
| macOS GPUI | 248/249 (8/8 parity) | 12/12 PASS | `scenarios/catalog/stress-views.e2e.ts`, `scenarios/drag-card/{drag-card,gestures}.e2e.ts`, `platform/a11y-overlays/keyboard-a11y.e2e.ts` |
| iOS 26.5 Sim | 297/306 (8/8 parity) | 19/19 PASS | `platform/shadcn/{modal-scrim,modal-scroll-lock,invite-dialog-stays-put}.e2e.ts`, `scenarios/shadcn/invite-dialog.e2e.ts`, `scenarios/react-shadcn-base/collection.e2e.ts`, `scenarios/starter-app/scroll-tap.e2e.ts`, `scenarios/drag-card/{drag-card,gestures}.e2e.ts` |
| Android API 34 | 296/297 (8/8 parity) | 13/13 PASS | `platform/keyboard/keyboard.e2e.ts`, `platform/shadcn/modal-scrim.e2e.ts`, `scenarios/shadcn/invite-dialog.e2e.ts`, `scenarios/drag-card/{drag-card,gestures}.e2e.ts` |

### Benchmarks (`origin/main` `f01f2bc65` vs `04e8435e6` / `6359d5e65`)

| ID | Target & metric | Baseline (`f01f2bc65`) | Branch | Gate |
|---|---|---|---|---|
| A1 | macOS Starter launch med / p95 (40 pairs, 100% adopt) | 164.3 / 176.2 ms | +1.18% / −0.31% | PASS |
| A2 | iOS CoinList gaps >25 ms (5 unloaded runs) | `[0,0,0,0,0]` | `[0,0,1,0,0]` (`04e8435e6`); `[0,0,0,0,0]` (`6359d5e65`) | Issue #238 |
| A3 | iOS Bouncing Balls (5 runs, 100/100 moving) | 59.94 fps / 0 drops | `layout_runs=[0,0,0,0,0]`, 0 drops | PASS |
| A4 | Layout & text measure cache (60 pairs) | 5.43 ms / 3,000 calls | 4.56 ms (−16.2%) / 100 calls | PASS |
| A5 | Android JNI steady-state commit allocs | 816 B/commit | `0.0 B/commit` | PASS |
| A6 | Rust microbench (mount / width / 100k style) | 29.61 / 3.28 / 9.10 ms | −47.6% / −14.4% / −21.1% | PASS |
| A7 | Stripped binaries (macOS / iOS Hermes / plain) | 15.67 / 18.45 / 4.15 MB | −0.53% / +0.55% / +0.74% | PASS |

Correction: A5 is measured by [`BatchAllocationTest.kt`](../../native/android/bakenative/src/test/kotlin/com/bakenative/batch/BatchAllocationTest.kt) on a PC JVM: the Kotlin decoder, not JNI and not a device. The repository has no runnable harness for the A6 numbers.

The Rust commit path without JNI and Kotlin is now measured with [`commit_bench.rs`](../../native/rust/crates/bake-host-android/examples/commit_bench.rs), in alternating pairs of runs; it does not reproduce the A6 numbers.

### Next (post-merge follow-ups and operating rules)

1. **PR #236 (`feat/host-semantics-core`, rebased on `main`)**: enforce "hosts do not decide semantics" with shared `Doc` pointers, no second tree, and no reconcile pass. Keep hot-path hops ≤ `origin/main`, add the Chromium visual parity gate, HTML diagnostics, `bake migrate-primitives`, core `AxRole` defaults, and scoped JNI codegen.
2. **`feat/explicit-keyboard` (new PR from `main`)**: remove `Keyboard.setAvoidanceMode` and host auto-avoidance; make RN-style explicit keyboard components + 0-hop Rust Doc keyboard signal the only path.
3. **Follow-up issues**: #238 (A2 iOS CoinList 5-run remeasurement on `main`).
4. **Operating rules**: ship small PRs from `main` (≤ ~1,500 lines) certified with delta E2E (`retries=0`), hot-path A1–A7, and `pnpm check`. Run full 5-platform suites on `main` on a schedule.

## Alternatives

| Option | Why not |
|---|---|
| Op-stream or shadow-tree diff bridge | Adds serialization, allocation, and thread hops on commits and `ViewRef` frames. |
| Keep 78 HTML tags and RN-only CSS subset | Retains browser layout bloat or regresses Lynx-level CSS already passing WPT on `main`. |
| Chase an arbitrary ~21k host LOC target | Remaining host LOC is OS bindings, widgets, IME, and text shaping; bounded compatibility cost matters instead. |

## Expected result

| # | Check | How | Expect | Seen |
|---|---|---|---|---|
| E1 | Contracts & Rust suites | `cargo test --manifest-path native/rust/Cargo.toml -p bake-host-gpui -p bake-core -p bake-abi` | 946 passed, 0 failed (`fd4d0a0f4`); `#![forbid(unsafe_code)]` on `bake-services` | ✅ 2026-12-20 |
| E2 | Rules, names, public APIs | `node tools/check-{repo-rules,legacy-names,native-api,swift-api,js-api,deps}.ts` | exit 0 (6,773 files, 314 C ABI, 212 Swift, 63 pkgs, 0 host ratchets) | ✅ 2026-12-20 |
| E3 | Apple & Android unit suites | `swift test --package-path native/uikit`; iOS 26.5 `xcodebuild test`; `native/android/gradlew :bakenative:testDebugUnitTest` | 126/126 macOS, 363/363 iOS XCTest (`fd4d0a0f4`), 548/548 Android JVM (`127e57ea7`) | ✅ 2026-12-20 |
| E4 | CSS WPT & 0-gap oracles | `tests/conformance/wpt/` (`7f98b594f`) + `oracle-gaps` (`rn-compat`, `style-values`) | 277 CSS props, 11,213 WPT passed (11,216 fixtures at `fd4d0a0f4`), 0 stale xfails, 0 gaps | ✅ 2026-12-20 |
| E5 | Full Mac CI gate | `pnpm check --base origin/main --no-cache` (`fd4d0a0f4`, default macOS `TMPDIR`) | 19/19 stages PASS (including `kotlin-api`) | ✅ 2026-12-20 |
| E6 | 5-platform E2E & catalog | `pnpm e2e:{web,windows,macos,ios,android} --retries 0` (`04e8435e6` full + `fd4d0a0f4` delta) + `check-brownfield` | 66/66 delta PASS, 32/32 Chromium parity PASS, 84 rows / 0 HTML tags | ✅ 2026-12-20 |
| E7 | A1–A7 benchmarks vs `main` | `tests/e2e/pipeline.bench.config.ts` & `native/rust` release bench (`f01f2bc65` vs `04e8435e6`/`6359d5e65`) | A1, A3 (`layout_runs=0`), A4–A7 PASS (≤3%); A2 tracked in #238 | ✅ 2026-12-20 |
| E8 | Host LOC & naming audit | [Counting command](native-host-reconciler-plan/remaining-host-loc.md#counting-command-and-filter) + `node tools/check-legacy-names.ts` | 109,286 → 104,039 (−5,247), 153 rows audited, 0 legacy names | ✅ 2026-12-20 |

## Not doing

- Third-party RN or DOM UI shims (`reanimated`, `expo-*`, `@radix-ui/*`) — unsupported imports fail closed.
- HTML document layout (`table`, `fieldset`, `inline_ifc`) or `FlatList` — apps use the 14 primitives (`List`, `SectionList`, `WebView`).

## Risks

| Risk | Signal | Response |
|---|---|---|
| Cross-OS GPUI compile breaks (e.g., `mac_glyphs.rs` missed on Windows) | Mac build fails after Windows-only GPUI edit | Require `cargo check -p bake-host-gpui --target aarch64-apple-darwin` or Mac build on GPUI changes. |
| Skipped `kotlin-api` check when `KOTLIN_HOME` is absent | Mac `pnpm check` catches Kotlin API drift late | Require Kotlin API verification on every `native/android` change. |
| A2 iOS CoinList single >25 ms gap (`04e8435e6` run 3) | Gap recurs under unloaded `main` measurement | Tracked in issue #238; fix in a small PR if reproducible. |
