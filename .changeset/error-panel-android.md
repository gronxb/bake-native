---
"@bake-native/core": minor
---

A debuggable Android app shows a JavaScript error that no code catches in a red panel over the page, as an iOS app can. Before, the saved first screen could look fine while its JavaScript had stopped, and the error was only in Logcat. Set `rootView.showsUncaughtErrors = false` before loading the bundle to turn it off. Release builds stay as they are.
