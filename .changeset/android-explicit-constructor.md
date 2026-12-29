---
'@bake-native/codegen': patch
---

Android apps now pass the view's `Context` to native modules that declare their Kotlin primary constructor with `constructor`, `public constructor` or `internal constructor`. This fixes a build failure when the generated registry tried to call a missing no-argument constructor.
