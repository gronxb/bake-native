---
'@bake-native/toolchain-darwin-arm64': patch
'@bake-native/toolchain-darwin-x64': patch
'@bake-native/toolchain-linux-x64': patch
'@bake-native/toolchain-win32-x64': patch
'bake-native': patch
---

`console.log` in a native app (iOS, Android, macOS, Windows) and in its Web Workers now prints objects, arrays, `Map`/`Set`, errors and other values readably in the `bake dev` / `bake run` terminal, like Node's `util.inspect`, instead of `[object Object]`. `console.log('worker reply', { digest: 'ab12', rounds: 3 })` prints `worker reply { digest: 'ab12', rounds: 3 }`. The output stays on one line and is bounded: depth 2, 100 items per container, `[Circular]` for cycles, and getters are shown as `[Getter]` without running them. Errors print their stack. Numbers print in full (`1234567`, not `1.23457e+06`) and BigInts keep their `n`. Strings are printed unchanged.
