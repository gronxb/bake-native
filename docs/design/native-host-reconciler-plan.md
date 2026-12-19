# Zero-hop NativeHostConfig and Lynx/RN host reconciler rewrite

> **TL;DR** Unify all native hosts behind one zero-hop `NativeHostConfig` contract, safe Rust services, 14 core primitives, and a strict W3C RN/Lynx CSS subset. PR #235 stays draft until 5-platform E2E, 19/19 `pnpm check`, and A1–A7 benchmark gates pass.

Status: Draft · Owner: BakeNative Core · Date: 2026-12-20 · Type: decision

## Problem

Three native hosts totaled ~126.5k LOC and duplicated `PrefetchStore`, text caches, timers, geometry, and browser-HTML channels (`apple_extras`, Android `css_*`, HTML IFC/table/fieldset). Supporting 78 HTML tags stalled new hosts without helping mobile apps.

## Decision

Move BakeNative to one zero-hop `NativeHostConfig` trait, `#![forbid(unsafe_code)]` services, generic `Doc<H: NativeHostConfig>`, 14 core primitives (`0..13`), and a strict W3C RN/Lynx CSS subset (Chromium reference).

1. Preserve 0-hop paths: JSI writes `bake_node*`, 14-bit dirty masks skip clean subtrees, `ViewRef` bypasses layout, fixed-box `<Text>` skips layout, and `.baked` loads directly.
2. Dispatch statically for GPUI and `MockHostConfig`, via `CHostVTable` on iOS, and via one `on_commit_end()` JNI flush on Android.
3. Apply only three W3C UA declarations to `<View>` (`display: flex; flex-direction: column; box-sizing: border-box`); keep all other CSS initial values and isolate RN overrides to `reactNativeCompat: true`.
4. Gate PR #235 on an `origin/main` benchmark suite (A1–A7, ≥5 runs, median/p95, ≤3% tolerance) and four zero-hop optimizations (B1–B4).

### Phase progress ledger

| Stage | Scope | Commits | Status |
|---|---|---|---|
| 0–1B | `bake-host`, `bake-services`, generic `Doc<H>`, `-13.6k` HTML/IFC delete, `bake-css` W3C subset, 0-gap JS oracles | `ceda0583c`..`cc3160ec8` | Done |
| 2–3B & Waves A–B | GPUI, Android, and iOS live host cutovers (`Doc<H>` + generic `bake-jsi` + Rust `PrefetchStore`) + all critic fixes | `69e50de24`..`2ea8bcf55` | Done |
| 4A–4D | RN Tier 1 (`FlatList`, `SectionList`, `StatusBar`, `Appearance`, 0-hop `Animated`), `rn-compat` alias, Octane & CLI sync | `c5be6ba14`..`a59fed639` | Done |
| 5A & Stage 1 | Slim 5-field `DocHooks`, WASM/headless/GPUI off `HostCallbacks`, repo-wide naming cleanup, W3C `@layer`/`@property`/`outline-*` | `e329457d1`, `65b27c26c` | Done |
| Stage 2A–2B | Host diets (`-6,157` LOC, deleted `apple_extras*`), 238 `Doc::new()` tests migrated, `ffi.rs` off ratchet, `codex-relay` & `react-shadcn-base` CSS fixes | `dc18a1dd3`..`0dcfae865` | Done (Mac mini 1,359/1,359; 19/19 check running) |
| Stage 3 | `tags.rs` 78→14 (`KIND_TABLE_VERSION = 4`), signal schema, `.baked` samples, 0-gap `adoption.oracle`, `native-support.json`, 82 catalog ports + 3 retirements | in progress | Wave 1A running |
| Stage 4A–4B | A1–A7 benchmark gate vs `origin/main` (`C:\scratch\runs\<run-id>`), B1–B4 perf fixes, and 5-platform E2E | pending | Required before PR ready |

### Performance benchmark gate (A1–A7) and improvements (B1–B4)

| ID | Target | Metric / method | Baseline (`origin/main`) | Branch |
|---|---|---|---|---|
| A1 | `.baked` cold-start first frame | `first-frame` / `BakeBenchIOS` (≥5 runs, iOS Sim / Android / Win) | 546.5 ms (p95 1148) Sim | 530.5 ms (p95 535, −2.9%) Sim |
| A2 | CoinList scroll fps / dropped frames | `bench` pipeline (≥5 runs, `UICollectionView` / `RecyclerView` / GPUI) | 60.00 fps Sim | 60.01 fps (+0.02%) Sim |
| A3 | Bouncing Balls `ViewRef` motion | `bench` pipeline (≥5 runs): 120 fps device, `layout_runs == 0`/frame | 59.90 fps / 0 layouts Sim | 59.90 fps / 0 layouts Sim |
| A4 | Commit layout time & text measures | 10k layout / 1k text (60 paired runs); record `TextMeasureCache` hit rate | 5.43 ms / 3,000 calls | 4.56 ms (−16.2%) / 100 calls (96.7% hit) |
| A5 | Android commit JVM allocs & GC | `BatchAllocationTest` / `jvm_test` (1,000 commits); steady-state ≈ 0 B | 816 B/commit | **0 B/commit** (`4975c35c1` B1 ✅) |
| A6 | Rust microbench (`Doc<MockHostConfig>`) | 60 paired LTO runs: 10k mount / width commit / 100k JSI `set_style` | 29.61 / 3.28 / 9.10 ms | **15.50 (−47.6%) / 2.81 (−14.4%) / 7.18 (−21.1% ✅)** |
| A7 | Release binary size (LTO + strip) | Stripped release bytes (iOS fat LTO Hermes / no-Hermes, ≤+3%) | 18,452,968 / 4,149,912 B | **18,408,448 (−0.24%) / 4,045,664 (−2.51%) ✅** |
| B1 | Android zero-alloc JNI batch | Reuse `DirectByteBuffer` + 4,096-entry string dict in `jni_sink.rs` & decoder | 816 B/commit | **0 B/commit** (`4975c35c1`, 40/40 + 507/507 ✅) |
| B2 | JSI zero-indirection dispatch | Outline non-generic `DocCore` + direct C→Rust symbols (`410044c83`) | 9.10 ms | **7.18 ms (−21.1%, 60/60 pairs ✅)** |
| B3 | GPUI retained-scene reuse | Reuse scene `Vec` buffers & dirty-subtree world-transform updates in `retained.rs` | — | ⏳ |
| B4 | Deduplicate host measure caches | Remove redundant Swift/Kotlin/GPUI text caches; zero-alloc `TextMeasureCache` key | — | ⏳ |

## Alternatives

| Option | Why not |
|---|---|
| Op-stream or shadow-tree diff bridge | Adds per-frame allocation and serialization hops on commits and `ViewRef` frames. |
| Keep 78 HTML tags + Chromium 1px HTML | Keeps pull-FFI channels (`apple_extras`) and browser layout bloat across all hosts. |
| Monomorphize `Node` and `TaffyLayout` over `H` | Multiplies binary size and compile times with no runtime gain. |

## Expected result

| # | Check | How | Expect | Seen |
|---|---|---|---|---|
| E1 | `bake-host` & `bake-services` contracts | `cargo test -p bake-host -p bake-services` | 43 unit/oracle tests pass, `#![forbid(unsafe_code)]` on services | ✅ 2026-12-19 |
| E2 | Repo rules, legacy names, C/Swift ABI | `node tools/check-repo-rules.ts && node tools/check-native-api.ts && node tools/check-swift-api.ts` | exit 0 (`314` C ABI entries, `212` Swift symbols, `0` legacy names) | ✅ 2026-12-20 |
| E3 | Core `Doc<H>`, 0-layout GPU/Text & `TextMeasureCache` | `cargo test -p bake-core -p bake-abi -p bake-jsi -p bake-host-gpui -p bake-host-android` | All tests and 9 host oracles pass; `ffi.rs` off ratchet | ✅ 2026-12-20 |
| E4 | JS/TS 0-gap oracles (`style`, `view-defaults`, `rn-compat`, `adoption`) | `oracle-gaps` per owned source | 0 surviving gaps across all owned sources | ⏳ `adoption` in Stage 3 |
| E5 | Full Mac mini CI & Swift 6 iOS Simulator | `pnpm check --base origin/main --no-cache` + Swift 6 XCTest | 19/19 `pnpm check` PASS; 324/324 iOS Sim PASS | ✅ 2026-12-20 (`0dcfae865`, 19/19 PASS) |
| E6 | 5-platform E2E & Brownfield catalog | `pnpm e2e:{web,windows,android,ios,macos}` + `check-brownfield` | 84 catalog scenarios pass on all 5 targets | ⏳ Stage 3–4 |
| E7 | A1–A7 benchmark gate vs `origin/main` | `C:\scratch\runs\gate-410044c83-20261220-043030\summary.md` | ≤3% regression vs baseline; A1 ≤300 ms; A3 0 layout/frame | ✅ Mac A6 (−21.1%) & A7 (−0.24%) PASS; Android/Win A1–A5 next |
| E8 | B1–B4 zero-hop optimizations | `cargo test -p bake-host-android -p bake-jsi -p bake-host-gpui` + `dumpsys gfxinfo` | A5 ≈ 0 B/commit; B2/B3/B4 tests pass with 0 regressions | ⏳ Stage 4B |

## Not doing

- Third-party RN or web UI shims (`reanimated`, `expo-*`, `@radix-ui/*`) — unsupported imports fail closed.
- Full HTML document layout (`table`, `fieldset`, `inline_ifc`, CSSOM `offsetLeft/Top`) — complex web content uses `WebView`.

## Risks

| Risk | Signal | Response |
|---|---|---|
| W3C `min-*: auto` increases layout text measurements | A4 shows more measure calls than `origin/main` | Keep W3C semantics; record cost and hit rate, optimize via B4 cache. |
| Windows `C:` disk exhaustion from Cargo `build-dir` | `Get-PSDrive C` drops below 40 GB | Wipe `native/rust/target` between idle builds; use `-p <crate>` only. |
| Ratchet or 800-line cap regression | `check-repo-rules.ts` fails | Split modules ≤550 lines and lower/remove caps in `file-size-ratchet.json`. |
