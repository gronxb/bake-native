---
'@bake-native/core': minor
---

Android 9 (API 28) is the new minimum. Apps with `minSdk` 28 can now use the library: `android.minSdk` accepts 28 and defaults to it. To keep Android 10 as the minimum of your app, set `android: { minSdk: 29 }`.

`bake package check` no longer refuses a package that needs a newer Android version than the runtime; it prints the version. `bake package host-check --min-sdk <API>` compares each package with your app and fails when one needs more.
