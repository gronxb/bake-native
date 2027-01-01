---
"@bake-native/octane": patch
---

The Octane build now reports an attribute written twice on `View` or `Text`, such as `<View class="a" class="b">`. It also reports one written on both sides of a spread. A single attribute after a spread still overrides the spread value.
