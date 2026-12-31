---
'@bake-native/compiler': patch
---

Ignore invalid `@supports` rules with trailing tokens after a negated condition. Wrap the negation in parentheses to combine it with `and` or `or`.
