# Radix dialog on native

> **TL;DR** `@radix-ui/react-dialog` runs as published; native builds swap only the DOM-driving modules under it for the stand-ins in `packages/react/radix/`. A dialog opens modal, closes on an overlay press, Escape, iOS's accessibility escape and Android's Back.

Status: Accepted · Owner: gronxb · Date: 2026-12-12 · Type: explanation

Part of [React shadcn/ui on native](../react-shadcn-native.md).

## Problem

The dialog itself needs no DOM: `react-primitive`, `react-slot`, `react-context`, `react-id` and the state hooks run as published.
The modules under it listen on `document`, walk the tree and write styles, which native targets do not have.

## Decision

Native builds resolve these modules to stand-ins (`NATIVE_MODULES`, `packages/react/compiler.ts`):

| Module | On the web | On native |
|---|---|---|
| `@radix-ui/react-portal` | `createPortal` into `document.body` | a portal into the root of the React tree, after the screen. It mounts after the first commit, so a baked first frame never holds one; a dialog open on the first screen mounts on the frame after |
| `@radix-ui/react-focus-scope` | focus listeners, a tree walker, sentinels | `aria-modal="true"` on the scope: the core moves focus in, keeps Tab inside and returns focus to the trigger. The auto-focus callbacks still run; one that prevents the default focuses its own element |
| `@radix-ui/react-focus-guards` | sentinel `<span>`s on `body` | nothing: the core confines focus |
| `@radix-ui/react-dismissable-layer` | `document` pointer, key and focus listeners | Escape and Back are a close request: each layer is a `CloseWatcher`, so the newest layer hears it wherever focus is, with a keydown-like event for `onEscapeKeyDown`. Without `CloseWatcher`, a `keydown` that bubbles to any layer goes to the highest. The document's `pointerdown` is outside unless it went down in the layer's React tree or a branch |
| `react-remove-scroll` | wheel and touch listeners, a style tag | `document.body.style.overflow = 'hidden'` while mounted |
| `aria-hidden` | `aria-hidden` on every sibling | nothing: the core reads only an `aria-modal` dialog while it is open. `@radix-ui/primitive` re-exports this `hideOthers` |
| `@radix-ui/react-presence` | computed style and `animationstart` / `animationend` / `animationcancel` | the same state machine through element handles, listening for `animationend` only. The start animation is read when the state changes; an exit animation taken away ends the wait on the next render or frame. On the first screen it reads on the frame after the first commit |
| `@radix-ui/primitive` | `composeEventHandlers` and helpers that read `window` | `composeEventHandlers` |
| `@radix-ui/react-use-layout-effect` | a no-op without `document` | React's `useLayoutEffect` |
| `react-dom` | `createPortal`, `flushSync` | the native reconciler's portal and sync flush (`dom.js`) |

Radix and Tailwind select state through attributes (`aria-expanded:`, `data-open:`). React on native writes a boolean `aria-` or `data-` value as its text, as react-dom does, so `[aria-expanded="true"]` matches.

`hidden` reaches the core as an attribute and leaves it when false. The core's `[hidden] { display: none }` hides a closed Collapsible content or an unselected tab panel.

A custom portal `container` throws with the supported form. Focus leaving a layer is not reported.

### A press on the overlay

The published dialog defers a touch or primary-button press on its overlay to the document's `click`, which the native document does not dispatch.
So the native layer ends a deferred press on `pointerup` over a surface the layer's owner registered (the overlay). A cancelled press (a scroll, a drag away) does not dismiss.

### The close request

Each host sends the platform's close request to the core, which closes the newest close watcher or modal. With none open the request stays the host app's.

| Host | Close request |
|---|---|
| iOS | the accessibility escape (VoiceOver's two-finger scrub, `accessibilityPerformEscape`), and Escape on a hardware keyboard |
| Android | Back (the key before API 33, the window's back callback from API 33), and Escape on a hardware keyboard |

## Expected result

| # | Check | How | Expect | Seen |
|---|---|---|---|---|
| E1 | Portal, Presence, layers and close requests behave as above | `pnpm exec vitest run packages/react/radix.test.ts` | `86 passed`, 0 failed | ✅ 2026-12-12 |
| E2 | Presence never asks for `animationstart` or `animationcancel` | `pnpm exec vitest run packages/react/radix.test.ts -t "animationstart"` | `1 passed` | ✅ 2026-12-12 |
| E3 | Booleans on `aria-` / `data-` are sent as text | `pnpm exec vitest run packages/react/native-reconciler.test.ts -t "aria- or data-"` | `1 passed` | ✅ 2026-12-12 |
| E4 | Android routes Back to the core from API 33 | `native/android/bakenative/src/main/kotlin/com/bakenative/BakeNativeRootView.kt:2139` | `SDK_INT >= 33` registers `OnBackInvokedCallback` → `handleBackPress` | ✅ 2026-12-12 |
| E5 | A device dialog closes on the dimmer, the close request and confirmation | `E2E_IOS_DEVICE=<udid> pnpm e2e:ios scenarios/react-shadcn/summary-dialog.e2e.ts platform/react-shadcn/dialog-close-request.e2e.ts`, after `node tests/e2e/prepare.ts ios` | the run passes | ⏳ needs a simulator |
