# Zero-hop NativeHostConfig and Lynx/RN host reconciler rewrite

> **TL;DR** We unify three native hosts behind one zero-hop `NativeHostConfig` contract (`bake-host`), safe Rust services (`bake-services`), and 14 core UI primitives. `bake-host` and `bake-services` already pass 40 tests and model oracles (`ceda0583c`), preserving 0-hop GPU updates and `.baked` startup.

Status: Draft · Owner: BakeNative Core · Date: 2026-12-19 · Type: decision

## Problem

Three native hosts total ~126.5k LOC (iOS ~30k, Android ~51.6k, GPUI ~43.5k). They duplicate `PrefetchStore`, text caches, timers, geometry, and browser-HTML pull channels (`apple_extras`, Android `css_*`, HTML IFC/table/fieldset/controls). Maintaining Chromium 1px parity across 78 tags stalls new hosts and adds maintenance overhead without helping mobile apps.

## Decision

We will move BakeNative to one zero-hop `NativeHostConfig` trait (`bake-host`) and `#![forbid(unsafe_code)]` services (`bake-services`). We will genericize `bake-core` onto `Doc<H: NativeHostConfig>` and narrow primitives to 14 core views. Every container shares one `flex` + `column` + `border-box` default, shrinking each host to ~6–8k LOC.

1. Keep 0-hop paths intact: JSI writes `bake_node*`, 14-bit dirty masks skip clean subtrees, `ViewRef` bypasses layout, fixed-box `<Text>` skips layout, and `.baked` loads directly.
2. Use static dispatch for Rust hosts (`Doc<GpuiHost>`, `Doc<MockHostConfig>`), direct `CHostVTable` calls on iOS, and one Android JNI batch flush in `on_commit_end()`.
3. Keep `UICollectionView` (iOS) and `RecyclerView` (Android) as first-class `HostNodeKind::List` adapters via `set_list_config` and `list_scroll_to`.
4. Track every phase and commit in the ledger below so any session can resume directly from this file.

### Lynx/RN reference `<View>`/`<view>` defaults

All five targets (`bake-css`, `style.js`, Web `.bn-view` UA stylesheet) consume one single-source default table without platform or renderer forks:

| Property | Default | Fail-closed rule |
|---|---|---|
| `display` / `flex-direction` | `flex` / `column` | `inline`, `block`, `inline-block`, `table*` fail closed |
| `box-sizing` / `position` / `overflow` | `border-box` / `relative` / `visible` | No margin collapsing; only `ScrollView`/`List` scroll |
| `align-items` / `align-content` | `stretch` / `flex-start` | Cross-axis stretch (Lynx/RN) |
| `flex-shrink` / `flex-basis` | `0` / `auto` | Opt into `1` explicitly (e.g. Tailwind `shrink`) |
| `min-width` / `min-height` | `0` / `0` | No automatic `min-content` floor (Lynx/RN) |
| Raw text child in `<View>` | Disallowed | Fail closed at build/dev time; wrap text in `<Text>` |

### Phase progress ledger

| Phase | Scope | Commit | Status |
|---|---|---|---|
| 0+1A | `bake-host` (`NativeHostConfig`, `CHostVTable`, `MockHostConfig`, 0-hop oracle) + `bake-services` (`TextMeasureCache`, `PrefetchStore`, `TimerScheduler`, model oracles) | `ceda0583c` | Done |
| 1B-1 | `bake-core` `Doc<H: NativeHostConfig>`, `Node::doc` type erasure, `TextMeasureCache` integration, core 0-hop/0-layout/`.baked` oracles | `15582c3bb` | Done |
| 1B-Oracle | `@tanstack/oracles` 0-gap suite for `packages/core/src/style.js` + 4 defect fixes | `f63dfd06e` | Done |
| 1B-2 | Remove 20 HTML/IFC/table/fieldset/picker/offset-metrics modules, shrink `tags.rs` to 14 primitives, sync `bake-css/src/support.rs` and `native-support.json`, remove CSS WPT/Chromium diff suites | `c233f4806` (`AGENTS.md`) | Approved (2026-12-19); queued behind 1B-1 review fixes |
| 2A | `bake-host-gpui` `bake-services::PrefetchStore` migration (`prefetch.rs` 1,099 → 360 LOC, ratchet removed) + static `GpuiNativeHost` | `69e50de24` | Done (385 GPUI tests) |
| 2B | Wire `GpuiNativeHost` into GPUI paint loop + Web DOM adapter (`.bn-view`) | pending | Queued behind 1B-2 |
| 3A | `bake-host-android` `AndroidHostBridge` (`impl NativeHostConfig`, single `on_commit_end()` Packed JNI flush, direct `ViewRef`, `RecyclerView` `List`) | pending | In progress (Codex 6.3 Astra) |
| 3B | iOS UIKit (`CHostVTable`, drop `apple_extras`, keep `UICollectionView`) + Android Kotlin thinning (`BakePrefetchStore.kt` removal); Mac mini `4127b76d-0bec-414b-8189-66a29380afa7` | pending | Queued |
| 4A | `@bake-native/react` RN Tier 1 (`FlatList`, `SectionList`, `StatusBar`, `Appearance`, `useColorScheme`, 0-hop `Animated` → `ViewRef`) | `c5be6ba14` | Done (176/176 React tests; adversarial review running) |
| 4B | Single-source Lynx/RN `VIEW_DEFAULTS` + Web `.bn-view` + RN Tier 1 `reactNativeCompat` fail-closed + 0-gap oracles + Octane sync | pending | In progress (Codex 6.3 Astra) |
| 5 | Delete transitional `HostCallbacks` compat layer, prune ratchet entries, run 5-platform checks & benchmarks | pending | Queued |

## Alternatives

| Option | Why not |
|---|---|
| Serialized op-stream or shadow-tree diff bridge | Adds per-frame allocation, encoding/decoding hops, and memory churn on every commit and `ViewRef` animation frame. |
| Keep 78 HTML tags + Chromium 1px conformance alongside RN | Preserves ~12k LOC of pull-FFI side channels (`apple_extras`, Android `css_*`) and 758 upstream WPT xfails across all three hosts. |
| Monomorphize `Node` and `TaffyLayout` over `H` | Multiplies binary size and compile times across `TaffyLayout`, `CssEngine`, `OverlayStack`, and `MotionEngine` with no runtime gain. |

## Expected result

| # | Check | How | Expect | Seen |
|---|---|---|---|---|
| E1 | `bake-host` 0-hop vtable equivalence & ABI safety | `cargo test -p bake-host` (in `native/rust`) | 14 unit/oracle tests + 1 compile-fail doctest passed, clippy `-D warnings` exit 0 | ✅ 2026-12-19 |
| E2 | `bake-services` safe state machines & reference model oracles | `cargo test -p bake-services` (in `native/rust`) | 17 unit + 8 oracle tests passed, `#![forbid(unsafe_code)]`, clippy `-D warnings` exit 0 | ✅ 2026-12-19 |
| E3 | Repo rules & legacy name gates | `node tools/check-repo-rules.ts` and `node tools/check-legacy-names.ts` | exit 0 (`6544 files ok`, no legacy names) | ✅ 2026-12-19 |
| E4 | `bake-core` generic `Doc<H>` + 0-layout GPU/fixed-Text + `TextMeasureCache` oracles | `cargo test -p bake-core --test vnext_host_oracles` | 4/4 core model oracles + 601 Rust tests pass, 305 C ABI entries matched | ✅ 2026-12-19 |
| E5 | JS RN style engine 0-gap oracle | `pnpm exec oracle-gaps --package . --config vitest.oracle.config.ts --seed 20261210 --source packages/core/src/style.js` | `oracle-gaps: done`, 537/537 + 5/5 killed, 0 gaps | ✅ 2026-12-19 |
| E6 | Host LOC diet & 5-platform regression parity | `pnpm check` (on Mac mini) + 5-platform E2E & benchmarks | native host total ~21k LOC (-83%), 0% regression on cold start / `ViewRef` | ⏳ |

## Not doing

- Third-party React Native or web UI library shims (`reanimated`, `gesture-handler`, `expo-*`, `@radix-ui/*`) — unsupported imports fail closed with diagnostics.
- Full HTML document layout (`table`, `fieldset`, `inline_ifc`, CSSOM `offsetLeft/Top`) — complex web content uses `HostNodeKind::WebView`.

## Risks

| Risk | Signal | Response |
|---|---|---|
| HTML/WPT removal conflicts with existing `AGENTS.md` conformance & E2E gates | `pnpm check`, `scenarios.test.ts`, or `fail-closed` tests fail on removed HTML tags | Obtain maintainer sign-off on the 4 policy decisions before executing Phase 1B-2; keep non-conflicting work moving meanwhile. |
| Ratchet or 800-line file-size cap regressions during refactors | `node tools/check-repo-rules.ts` fails `[file-size-ratchet]` | Split new modules below 550 lines and lower/remove entries in `tools/file-size-ratchet.json` in the same commit. |
| Windows `pnpm check` symlink `EPERM` blocks local full gate | `check-repo-rules.test.ts:997` fails on Windows | Gate locally on Windows with `cargo test`, `check-repo-rules.ts`, `check-legacy-names.ts`, and `oracle-gaps`; delegate full `pnpm check` and Apple builds to Mac mini. |
