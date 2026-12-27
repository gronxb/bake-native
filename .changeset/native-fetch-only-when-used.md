---
'@bake-native/core': patch
'@bake-native/compiler': patch
'@bake-native/react': patch
'bake-native': patch
---

A native bundle carries `fetch()` only when the app uses it. Before, BakeNative's own code brought it into every bundle. `URL`, `URLSearchParams`, `AbortController`, `AbortSignal` and `DOMException` are in every bundle and no longer bring `fetch()` with them.

`structuredClone()` of a `Blob` or `File` throws a `DataCloneError` when the app has no `Blob` or `File` constructor. Before, it returned an empty object.
