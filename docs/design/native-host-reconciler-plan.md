# Zero-hop NativeHostConfig and Lynx/RN host reconciler rewrite

> **TL;DR** We unify three native hosts behind one zero-hop `NativeHostConfig` contract (`bake-host`), safe Rust services (`bake-services`), and 14 core UI primitives. `bake-host` and `bake-services` already pass 40 tests and model oracles (`ceda0583c`), preserving 0-hop GPU updates and `.baked` startup.

Status: Draft · Owner: BakeNative Core · Date: 2026-12-19 · Type: decision

## Problem

Three native hosts total ~126.5k LOC (iOS ~30k, Android ~51.6k, GPUI ~43.5k). They duplicate `PrefetchStore`, text caches, timers, geometry, and browser-HTML pull channels (`apple_extras`, Android `css_*`, HTML IFC/table/fieldset/controls). Maintaining Chromium 1px parity across 78 tags stalls new hosts and adds maintenance overhead without helping mobile apps.

## Decision

We will move BakeNative to one zero-hop `NativeHostConfig` trait (`bake-host`) and `#![forbid(unsafe_code)]` services (`bake-services`). We will genericize `bake-core` onto `Doc<H: NativeHostConfig>` and narrow primitives to 14 core views. Every container shares one `flex` + `column` + `border-box` default, shrinking each host to ~6–8k LOC.

1. Keep 0-hop paths intact: JSI writes `bake_node*`, 14-bit dirty masks skip clean subtrees, `ViewRef` bypasses layout, fixed-box `<Text>` skips layout, and `.baked` loads directly.
2. Use static dispatch for Rust hosts (`Doc<GpuiNativeHost>`, `Doc<MockHostConfig>`), direct `CHostVTable` calls on iOS, and one Android JNI batch flush in `on_commit_end()`.
3. Keep `UICollectionView` (iOS) and `RecyclerView` (Android) as first-class `HostNodeKind::List` adapters via `set_list_config` and `list_scroll_to`.
4. Track every phase and commit in the ledger below so any session can resume directly from this file.

### W3C UA declarations and CSS initial values for `<View>`/`<view>`

All five targets (`bake-css`, `style.js`, Web `.bn-view` UA stylesheet) follow W3C/WHATWG semantics with Chromium as the reference oracle. Only three UA-origin declarations apply to `<View>`/`<view>`; every other property keeps its CSS initial value:

| Property | Value | Origin / rule |
|---|---|---|
| `display` / `flex-direction` / `box-sizing` | `flex` / `column` / `border-box` | UA-origin declarations (unsupported `display` like `inline`, `table*` fail closed) |
| `flex-shrink` / `flex-basis` / `flex-grow` | `1` / `auto` / `0` | W3C CSS initial values (RN `flexShrink: 0` lives only in RN-compat components) |
| `min-width` / `min-height` | `auto` / `auto` | CSS Flexbox §4.5 automatic minimum size (RN `0` lives only in RN-compat components) |
| `align-items` / `align-content` / `justify-content` | `normal` / `normal` / `normal` | W3C CSS initial values (`align-items: normal` stretches flex items) |
| `position` / `overflow` / `z-index` | `static` / `visible` / `auto` | W3C CSS initial values (RN `position: relative` lives only in RN-compat components) |
| Raw text child in `<View>` | Anonymous flex item | CSS Flexbox §4 (reuses `Text` layout path without general HTML IFC) |

### RN/Lynx-sized W3C CSS subset cutline

Supported properties follow W3C/WHATWG semantics (Chromium reference) with subset WPT & 0-stale `xfail.json`; everything outside fails closed at build time:

| Category | Supported subset | RN / Lynx | W3C specification |
|---|---|---|---|
| Box & sizing | `width`/`height`/`min-*`/`max-*`, `margin*`, `padding*`, `border*`, `box-sizing`, `aspect-ratio` | Both | CSS Box Model 3, CSS Sizing 3 |
| Flexbox | `display: flex \| none`, `flex-*`, `align-*`, `justify-*`, `gap`/`row-gap`/`column-gap`, `order` | Both | CSS Flexbox 1 |
| Positioning & clip | `position: static \| relative \| absolute \| sticky`, `top`/`right`/`bottom`/`left`, `z-index`, `overflow` | Both | CSS Positioned Layout 3, CSS Overflow 3 |
| Paint & visual | `color`, `background-color`, `linear-gradient()`, `border-radius`, `box-shadow`, `opacity` | Both | CSS Color 4, Backgrounds 3, Images 3 |
| Motion & transform | `transform`, `transform-origin`, basic `transition*` & `animation*`/`@keyframes` | Both | CSS Transforms 1, Transitions 1, Animations 1 |
| Typography (`Text`) | `font-*`, `line-height`, `letter-spacing`, `text-align`, `text-decoration`, `text-overflow`/line-clamp | Both | CSS Fonts 4, Text 3/4, Overflow 3 |
| Cascade & queries | Custom properties (`--*`, `var()`), simple selectors, `@media`, `:active`/`:focus`/`:disabled` | Lynx / Web | CSS Variables 1, Selectors 4, Media Queries 4 |
| Out of subset (fail-closed) | Grid, `@container`, `@layer`, complex pseudo-elements, `mask`, `filter`, `table`, `fieldset`, `inline`/`block` | Neither (default) | Fail-closed diagnostics (add on proven demand) |

### Phase progress ledger

| Phase | Scope | Commit | Status |
|---|---|---|---|
| 0+1A | `bake-host` (`NativeHostConfig`, `CHostVTable`, `MockHostConfig`, 0-hop oracle) + `bake-services` (`TextMeasureCache`, `PrefetchStore`, `TimerScheduler`, model oracles) | `ceda0583c` | Done |
| 1B-1 | `bake-core` `Doc<H: NativeHostConfig>`, `Node::doc` type erasure, `TextMeasureCache` integration, core 0-hop/0-layout/`.baked` oracles + all 7 review fixes (0-alloc cache hits, teardown safety, partial vtable fallback) | `15582c3bb`, `0dd941bf8` | Done (607 Rust tests, 9 host oracles) |
| 1B-Oracle | `@tanstack/oracles` 0-gap suite for `packages/core/src/style.js` + 4 defect fixes | `f63dfd06e` | Done |
| 1B-2A | Delete 20 HTML/IFC/table/fieldset/picker/offset-metrics modules (`-13,639` net LOC, 917 Rust tests, 3 ratchet caps lowered) | `f069aff69` | Done |
| 1B-2B | Freeze `bake-css` (203 props, 54 fail-closed rules, 0 stale xfails across 7,435 WPT CSS cases, `-5,230` net LOC) + native `bake-core` W3C `<View>` UA defaults (RED→GREEN, 458/458 tests) | `105075618`, `cc3160ec8` | Done |
| 1B-2C | Sync `css-diff` generator (Chromium CSS diff 44 → 0 unexpected), primitive CSS lint (0 findings across 1,032 inputs/target), and `support.mdx` | `c2909486c` | Done |
| 2A | `bake-host-gpui` `bake-services::PrefetchStore` migration (`prefetch.rs` 1,099 → 360 LOC, ratchet removed) + static `GpuiNativeHost` | `69e50de24` | Done (385 GPUI tests) |
| 2B | Wire `GpuiNativeHost` scene bridge (`scene/retained.rs`), `invalidate_font_metrics()`, prune 9 GPUI HTML/backdrop/mask modules (`-4,303` net LOC, 2 ratchets removed + 4 lowered, 368 GPUI tests) | `dbf0b89ea` | Done |
| 3A | `bake-host-android` `AndroidHostBridge` (`impl NativeHostConfig`, single `on_commit_end()` Packed JNI flush, direct `ViewRef`, `RecyclerView` `List`) + all 4 review fixes | `45a2aec17`, `91f14ea09`, `23c686120` | Done (40 Android tests + 9 core oracles) |
| 3B-Android | Android Kotlin 18-opcode `BakeCommitBatchDecoder`/`Applier` + `AndroidBatchRegistry` (`RecyclerView`) + `JniAndroidSink` & CSS mask/filter + `BakePrefetchStore.kt` diet (`-853` net LOC, ratchet removed) + all 8 critic fixes (#2–#9) | `87584b87e`, `1b2891ffb`, `b99fdeda7` | Done (489/489 JVM + 38 Rust + 6 JNI; runtime activation in Wave B2) |
| 3B-iOS | iOS `bake-abi` `CHostVTable` + `PrefetchStore` C ABI + zero-hop Swift `BakeNativeUIKitHost` (`UICollectionView` preserved) + all 8 review fixes & `bake-core` direct origin | `0b8c19716`, `759540fa5` | Part 1 + critic fixes PASS (Mac mini 951/951 incl. 329 iOS Sim); Part 2 in Wave B3 |
| Wave A | Generic zero-hop `bake-jsi` `JsiDocHandle` + 24-op `JsiDocOps` + C runtime constructor via `bake_jsi_runtime_new_with_ops` + 3-host Hermes equivalence + all 13 core/JSI/services review fixes (`Doc::set_hooks`, `discard_unclaimed`, `CUSTOM_TYPE_*` 8–18) | `a20504c53`, `5abab1610`, `491a5cd6d` | Done (476 core + 45 JSI + 28 services + 35 ABI) |
| Wave B1 | Live GPUI desktop host cutover onto `Doc<GpuiNativeHost>` + generic `BakeRuntime::new` + retained-scene paint adapter (`scene/retained`) + all 9 critic fixes | `c000be31b`, `27fc1a06c` | Done (382/382 GPUI tests, all files ≤ 535L) |
| Wave B2 | Live Android bootstrap cutover onto `Doc<AndroidHostBridge<JniAndroidSink>>` + generic Hermes + numeric `AndroidViewId` + all 10 review fixes (`CUSTOM_TYPE_*` 8–18, `-Xcheck:jni` clean) | `2cd172e07`, `b577cefe6`, `fa1ca8439` | Done (37/37 Rust Hermes + 502/502 JVM) |
| Wave B3 | Live iOS UIKit root cutover onto `NativeDoc` + `BakeNativeUIKitHost` + Rust `PrefetchStore` + all 10 review fixes (`Doc::set_hooks`, `discard_unclaimed`, `CUSTOM_TYPE_*` 8–18, a11y, keyboard guard) + Swift 6 fix | `4ff7712b7`, `42ff3df83`, `2ea8bcf55` | Mac mini PASS **345/345 iOS Sim + 131 macOS + 37 ABI** |
| 4A | `@bake-native/react` RN Tier 1 (`FlatList`, `SectionList`, `StatusBar`, `Appearance`, `useColorScheme`, 0-hop `Animated` → `ViewRef`) + all 8 review fixes | `c5be6ba14`, `9c5198db7` | Done (55/55 + 176 React tests) |
| 4B | W3C `VIEW_UA_DECLARATIONS` / `VIEW_COMPUTED_DEFAULTS` / `RN_VIEW_COMPAT_DEFAULTS` + live `primitives.css`/`primitives.js` W3C alignment + RN Tier 1 `rn-compat` virtual wrapper & 0-gap oracles (131/131 killed, RED→GREEN verified) | `1fd130f72`, `869a95bdb`, `3c5f981f8` | Done (0 gaps) |
| 4C | Wire `reactNativeCompat: true` Vite bundler alias & fail-closed RN import plugin (`rnCompatPlugin`) | `374f0b695` | Done (13/13 tests + real CLI web build verified) |
| 4D | CLI plain-object `reactNativeCompat` forwarding + `@bake-native/octane` 13-primitive alignment & W3C UA defaults | `edade1757`, `370f25c4b`, `a59fed639` | Done (60/60 tests, 0 AOT findings) |
| 5 | Slim 5-field `DocHooks`, migrate `bake-wasm`/`bake_headless`/`GPUI` off `HostCallbacks` (`bake_headless.rs` 811→541L off ratchet, 1,002 Rust tests), close final 3 `pnpm check` stages (16/19 → 19/19) | pending | Phase 5A done; final 3 gate fixes next |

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
| E4 | `bake-core` generic `Doc<H>` + 0-layout GPU/fixed-Text + `TextMeasureCache` oracles | `cargo test -p bake-core --tests` (in `native/rust`) | `direct_gpu_and_fixed_text_never_relayout` and `one_measurement_per_key_and_environment` pass with zero test failures | ⏳ Broader rerun pending. On 2026-12-19 the focused check recorded 4/4 oracles, 601 Rust tests and 305 matching C ABI entries. |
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
