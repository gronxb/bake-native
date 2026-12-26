---
"@bake-native/core": patch
---

Styles that depend on the place of an element now follow each change of the list: `:first-child`, `:last-child`, `:nth-child()`, `a + b`, `a ~ b`, and Tailwind's `space-y-*`, `divide-*`, `first:` and `last:`. An element that moves to another parent also takes the styles of its new ancestors. Before, these kept the look of the old place until something else restyled them.
