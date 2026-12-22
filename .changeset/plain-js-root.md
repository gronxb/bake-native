---
"@bake-native/core": patch
"@bake-native/octane": patch
"@bake-native/react": patch
"bake-native": patch
---

Return an idempotent `unmount()` handle from native mounts and run effect cleanups synchronously on host teardown. Unmount the active root before mounting another in the same document. Build plain JavaScript apps from `src/App.js` without installing a renderer.
