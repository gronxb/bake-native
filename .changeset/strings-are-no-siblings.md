---
"@bake-native/core": patch
---

A string beside elements no longer counts for `:first-child`, `:nth-child()`, `a + b` and the other selectors that ask for the place of an element, as in a browser. In `<View>Hello<Text className="first:font-bold">…</Text></View>` the `Text` is the first child.
