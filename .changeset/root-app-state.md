---
"@bake-native/core": minor
"@bake-native/react": minor
"@bake-native/octane": minor
"create-bake-app": minor
---

Use `useAppState()` in React and Octane to follow the lifecycle of the screen that owns the component. Global `AppState` remains available before mount in a standalone app. Embedded screens and apps with multiple roots now throw `E_ROOT_CONTEXT` on global access. Existing standalone iOS and Android hosts should set `rootView.isAppRoot = true` before loading their bundle.
