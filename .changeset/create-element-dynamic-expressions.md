---
"@bake-native/react": patch
---

Allow dynamic expressions such as function calls in `createElement` and compiled `jsx` type arguments by wrapping them in a single-evaluation runtime host check (`checked-host.js#create`), preserving fail-closed validation of unsupported host tags and props without double-evaluating the element expression.
