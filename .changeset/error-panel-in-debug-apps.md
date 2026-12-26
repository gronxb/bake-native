---
"create-bake-app": patch
---

A debug build of a new iOS app shows a JavaScript error that no code catches in a red panel. Before, the saved first screen could look fine while its JavaScript had stopped. In an existing app, set `rootView.showsUncaughtErrors = true` under `#if DEBUG` before loading the bundle. Release builds stay as they are.
