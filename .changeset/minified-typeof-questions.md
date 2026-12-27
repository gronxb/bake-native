---
"@bake-native/compiler": patch
"bake-native": patch
---

A native build accepts a minified library that asks whether a global exists before it uses it. A minifier writes `typeof window !== 'undefined'` as `typeof window < "u"`, and the build refused the use behind that test. A test with a text in backticks counts as well.
