---
"@bake-native/core": patch
"bake-native": patch
---

Preserve Frame-0 baked `fetch()` prefetches when modules call `NativeModuleRegistry.getEnforcing()` at top level, and surface clear build warnings when prefetch probing fails before discovering any request.
