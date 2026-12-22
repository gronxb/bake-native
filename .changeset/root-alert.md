---
"@bake-native/core": minor
"@bake-native/react": minor
"@bake-native/octane": minor
---

Use `useAlert()` in React and Octane to show dialogs on the owning screen. Embedded and multi-root apps now receive `E_ROOT_CONTEXT` from global `Alert.alert`. Standalone hosts should set `rootView.isAppRoot = true` before loading their bundle. Excess buttons throw `E_UNSUPPORTED` synchronously on Android and desktop (three buttons) and in browser dialogs (two).
