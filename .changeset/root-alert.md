---
"@bake-native/core": minor
"@bake-native/react": minor
"@bake-native/octane": minor
---

**Breaking change for existing standalone mobile hosts.** Import `useAlert` from `@bake-native/react` or `@bake-native/octane` to show dialogs on the owning screen. Embedded and multi-root apps now receive `E_ROOT_CONTEXT` from global `Alert.alert`. Standalone hosts should set `rootView.isAppRoot = true` before loading their bundle.

Disposing the root closes its dialog. Without a presenter, `alert` throws `E_UNAVAILABLE` before enqueue. Excess buttons throw `E_UNSUPPORTED` synchronously on Android and desktop (three buttons) and in browser dialogs (two).
