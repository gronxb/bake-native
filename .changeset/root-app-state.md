---
"@bake-native/core": major
"@bake-native/react": major
"@bake-native/octane": major
"create-bake-app": major
---

**Breaking change for existing standalone mobile hosts.** Global `AppState` reads and subscriptions now throw `E_ROOT_CONTEXT` when the host has no app-level root or multiple roots. Declare the single app root to keep global access, including before mount.

- On iOS, set `rootView.isAppRoot = true` before loading the bundle.
- On Android, set `rootView.isAppRoot = true` before loading the bundle.

New standalone starters already set this flag. For embedded screens, leave it off and call `useAppState()` from `@bake-native/react` or `@bake-native/octane` to follow the owning screen.
