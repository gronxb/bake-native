---
"@bake-native/core": patch
---

On iOS, a scroll view reaches the end of its content after a change inside a child of fixed size. Before, a text that got more lines, a larger line height or a wider box inside could end outside the range, and nobody could scroll to it.
