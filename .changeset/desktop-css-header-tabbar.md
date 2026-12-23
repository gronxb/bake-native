---
"@bake-native/core": patch
"@bake-native/react": patch
"@bake-native/octane": patch
"@bake-native/compiler": patch
"bake-native": patch
---

Draw `<Header>` and `<TabBar>` on macOS and Windows with the same CSS as on the web, so their titles, icons, colors and spacing match. The header keeps its height: 44 px, and 56 px with `largeTitle`. Web, macOS and Windows also show the header's `subtitle` when `largeTitle` is off.

On macOS, a header item's `systemImage` must now be a name from `header-icons.json`, as on the web, Windows and Android. `bake build` refuses another name.
