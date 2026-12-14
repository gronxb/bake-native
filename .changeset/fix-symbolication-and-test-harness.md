---
"bake-native": patch
"@bake-native/core": patch
"@bake-native/testing-react": patch
"@bake-native/testing-octane": patch
---

Harden production crash symbolication (3-number Hermes frames, worker chunks, `--debug-id` scoping, path traversal checks, `sourceRoot`, multi-line dynamic-import lowering, and `--no-sourcemap` cleanup) and component test harness (`fireEvent.scroll`/`layout`/`focus`/`changeText`, `cleanup()` isolation, `octaneTestPlugin()` bare `'octane'` aliasing, native module mock event refcounting, and `@bake-native/core` `workspace:^` peer range).
