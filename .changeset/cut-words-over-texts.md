---
"@bake-native/core": patch
---

On iOS, Android, macOS and Windows, `overflow-wrap: anywhere` and `overflow-wrap: break-word` now also cut a long word in a `Text` that has other `Text` components inside, as in a browser. Before, a long address with a bold part went past the edge of its box, whether the value came from a class, from `style` or from a parent. A `Text` without others inside was right already.

With `anywhere`, such a text can now also be narrower than its longest word, for example in a row. With `break-word` it still cannot.
