---
"@bake-native/core": patch
"@bake-native/react": patch
"@bake-native/octane": patch
---

On the web, a `List` with `estimatedItemHeight` no longer stops with a "maximum update depth" error when many rows are much smaller than the estimate. It measures them over several frames.
