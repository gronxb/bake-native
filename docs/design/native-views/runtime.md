# Native views at run time: the CustomView path, not the generated contract

> **TL;DR** Native hosts run views through the core's CustomView path. A view has a numeric type id; props, events and command arguments travel as JSON. Commands reach a hand-written switch. No host consumes the generated slot contract.

Status: Done (as described) · Owner: gronxb · Date: 2026-12-12 · Type: explanation

## Problem

The design promised no JSON and no lookup by name between JS and a platform view.
After the host rewrite (`native/uikit`, `native/android/bakenative`, `bake-host-gpui`), none of its core records exist.
A reader of the generated files would assume a contract that no host implements.

## Decision

We will describe what runs, and keep the design's contract as a list of what is gone.

| Step | What the code does today | Where |
|---|---|---|
| Create | JS makes a Custom node only for `customTypeId` or `data-bake-custom-type` ≥ 100; a spec'd `bake-<name>` tag, which carries neither, becomes a plain View | `packages/core/signal/signal-driver.js:493-519` |
| Type id | FNV-1a 32 of the view name, mapped into [1000, 60999], the same in JS, Swift, Kotlin and Rust | `packages/core/views.js:26`, `bake-core/src/custom_view.rs:23` |
| Host view | iOS asks `BakeNativeCustomViewRegistry` first, then built-ins (CameraView, WebView, SwiftUI, Chart, Video, SVG); Android likewise | `BakeUIKitHost.swift:908`, `BakeViewHost.kt:362` |
| Props | one JSON string (`__bn.customPayload`) applied with `applyCustomPayload` | `BakeUIKitHost.swift:371`, `BakeViewHost.kt:748` |
| Events | the host emits `(event, payloadJson)`; the driver parses it and calls the listener for that name, or `customevent` | `BakeUIKitHost.swift:877`, `signal-driver.js:3248-3252` |
| Natural size | the host reports it; CSS width still wins, height is not aspect-scaled | `BakeUIKitHost.swift:1064`, `custom_view.rs:117-141` |
| Commands | `viewCommand` calls `__bn.invokeViewCommand(node, view, command, args)` (or `__bnViews.<View>.<cmd>`), then the host's `invoke_view_command` | `packages/core/src/views.js`, `native/jsi/bake_jsi_bridge.cpp` |
| `.baked` | rows keep the custom type id and payload; loading rebuilds them with the same setters JS uses | `bake-core/src/baked.rs:461-486` |

Commands per host:

| Host | Handles | Thread |
|---|---|---|
| iOS | `invokeViewCommand` (`BakeUIKitHost.swift:1598`): Video `play`, `pause`, `seek`, and Modal (`showModal`, `hideOverlay`) only; anything else returns `unknown view command`; a node without a view returns success | the callback runs inside `MainActor.assumeIsolated` (`BakeUIKitHost.swift:711-713`) |
| Android | `invokeViewCommand` (`BakeViewHost.kt:1347`): Video (`play`, `pause`, `seek`, `setMuted`, `setVolume`, `setLoop`) and Modal; a node without a view returns success | the calling thread: `host_jni.rs:1498` calls it through JNI |
| macOS, Windows (`bake-host-gpui`) | none: the hook stays unset (`bake-jsi/src/lib.rs:104`), so a command throws `Native view command bridge not installed` (`bake_jsi.cpp:1289-1291`); a custom view is created without its type id and paints nothing | `host.rs:840`, `element.rs:2095` |
| Web | the element's own method, through `viewCommand` | `packages/core/views.js:61-95` |

`viewCommand` rejects with `E_DETACHED` (no mounted node) and `E_UNAVAILABLE` (no method). `E_INVALID` and `E_UNIMPLEMENTED` appear only in generated code.

### The v0.1 decisions, today

| # | Decision | Today |
|---|---|---|
| a | the platform view takes no input; the box does | not held: iOS `BakeVideoView` has its own play button (`BakeViews.swift:5598`); Android adds a `MediaController` when `controls` is set (`BakeViews.kt:4401`) |
| b | accessibility is the box's role and label | held: the component passes `role` (default the spec's) and `aria-label` to the box |
| c | attach binds the hatch before it applies props | gone: no hatch API exists |

Parity: role `nativeView` is masked (`tests/e2e/parity5/compare.ts:121`). The core gives it to Video, Canvas, Custom and Chart nodes (`bake-core/src/doc.rs:3521-3557`).

Determinism: a native view's pixels stay outside it. `.baked` keeps a Custom node's type id, so the first screen masks it too. A spec'd `bake-<name>` node is a `box` and is compared.

### Gone with the old crates

- Schema: `ViewKind.native = 12`, `ViewValue`, the `ViewProps` (26) and `ViewEvent` (25) records, `RenderRole::NativeView`.
- Core: the per-event throttle on the root clock, and the command queue until attach.
- Host calls: `bake_root_hatch_register` and `_bind`, `bake_root_push_events`, `IntrinsicSize` through `bake_root_layout_sync`.
- Tests: `native/rust/schema/tests/roundtrip.sh`. `compat.json` `schemaDigest` is now `0x8fe8c6073f52a96f`.

The Hermes bridge pieces still exist: `bake_engine_jsi`, `bake_engine_from_jsi`, `bake_js_invoker`, `bake_js_promise` (an unsettled drop rejects `E_DROPPED`), `bake::views::Promise`, `bake::views::define` and `views_smoke.cpp`. No host links them; hosts embed `native/jsi` through `bake-jsi` (`build.rs:36`).

## Expected result

| # | Check | How | Expect | Seen |
|---|---|---|---|---|
| E1 | Command dispatch is a hand-written switch per host | `git grep -n -e "func invokeViewCommand(" -e "fun invokeViewCommand(" -- native` | 2 hits, `BakeUIKitHost.swift:1598` and `BakeViewHost.kt:1347` | ✅ 2026-12-12 |
| E2 | Of the Rust hosts, only Android sets the command hook | `git grep -n "invoke_view_command: Some" -- 'native/rust/crates/bake-host-*'` | 1 hit, `bake-host-android/src/host_jni.rs:1786` | ✅ 2026-12-12 |
| E3 | No core record of the design remains | `git grep -n -e "ViewProps" -e "ViewValueKind" -- native/rust/crates` | no output, exit 1 | ✅ 2026-12-12 |
| E4 | Only built-in Custom kinds are masked | [doc.rs](../../../native/rust/crates/bake-core/src/doc.rs), `layout_dump_tag_and_role` | `nativeView` for Video, Canvas, Custom, Chart; `box` for View | ✅ 2026-12-12 |
| E5 | `viewCommand` codes on web and native | `pnpm exec vitest run packages/core/native-views.test.ts -t viewCommand` | `1 passed` | ✅ 2026-12-12 |

## Risks

| Risk | Signal | Response |
|---|---|---|
| A generated view renders an empty box on iOS and Android | its node dumps as role `box`; no platform view appears | emit `data-bake-custom-type` from the generator, or wire the generated bases into the hosts |
| Generated native event handlers read values by slot (`v[0]`) but the driver passes a parsed object | a payload field arrives `undefined` | align `nativeEventHandler` (`native-views.ts:821`) with the CustomView event shape |
| `throttleMs` is not applied on native (Video is safe: its iOS and Android players use a fixed 250 ms timer, `BakeViews.swift:5821`, `BakeViews.kt:4234`) | another view's throttled event arrives faster than its `throttleMs` on a device | throttle in the driver or the host |
