---
"@bake-native/core": patch
---

On iOS, Android, macOS and Windows, `overflow-wrap: anywhere` and `overflow-wrap: break-word` now also cut a long word in a `Text` that has other `Text` components inside, as in a browser. Before, a long address with a bold part went past the edge of its box, whether the value came from a class, from `style` or from a parent. A `Text` without others inside was right already. Set the value on the outermost `Text` or on a parent: on an inner `Text` it still has no effect there.

With `anywhere`, such a text can now also shrink below its longest word, for example in a row. With `break-word` it does not shrink that far by itself, but a narrower box still cuts the word.
