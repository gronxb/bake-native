---
"@bake-native/core": patch
---

Rules such as `.row:first-child`, `:last-child`, `:nth-child(odd)` and `.a ~ .b` need much less work in a long list. Each row now reads the list of its siblings at most once for such a rule. Before, it searched the list again for each sibling, so twice the rows took eight times the reads.
