---
"@bake-native/core": patch
"@bake-native/react": patch
"@bake-native/octane": patch
---

Keep a row of a `List` mounted, with its focus and text, when rows are added, removed or moved around it and its key stays on the screen. This applies to lists that scroll with the page and to every list on the web. A list with its own height on iOS, Android, macOS and Windows still mounts its rows again when their positions change.
