---
"@bake-native/core": minor
"@bake-native/react": minor
"@bake-native/octane": minor
"@bake-native/compiler": minor
"bake-native": minor
---

**Breaking change.** On macOS, the `systemImage` of a `<Header>` item must be a name from BakeNative's icon table. Before, any SF Symbol name worked there; now `bake build` refuses a name that is not in the table, as it already does for web, Windows and Android. Use one of the names in `node_modules/@bake-native/core/src/header-icons.json`, or give the item a `title` without `systemImage`.

`<Header>` and `<TabBar>` on macOS and Windows are now drawn with the same CSS as on the web, so their titles, icons, colors and spacing match. The header keeps its height: 44 px, and 56 px with `largeTitle`. Web, macOS and Windows also show the header's `subtitle` when `largeTitle` is off.
