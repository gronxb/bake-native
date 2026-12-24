---
"@bake-native/core": minor
"@bake-native/react": minor
"@bake-native/octane": minor
"@bake-native/compiler": minor
"bake-native": minor
---

**Breaking change.** `<Header>` and `<TabBar>` on macOS and Windows are now drawn with the same CSS as on the web, so their titles, icons, colors and spacing match. Three things that worked there no longer do:

- **A `transparent` header does not turn white by itself.** Its title and buttons had turned white; now they keep their normal colors, as on the web. Add two lines to a header over dark content:

  ```tsx
  <Header
    transparent
    titleColor="#ffffff"
    tintColor="#ffffff"
  />
  ```

- **A large title does not shrink when the page scrolls.** A header with `largeTitle` stays 56 px high. There is no replacement; leave out `largeTitle` for a header of 44 px.
- **On macOS, the `systemImage` of a header item must be a name from BakeNative's icon table.** Before, any SF Symbol name was accepted there. Now `bake build` refuses a name that is not in the table, as it already does for web, Windows and Android. Use one of the names in `node_modules/@bake-native/core/src/header-icons.json`, or give the item a `title` without `systemImage`.

On macOS and Windows a header's title is now centered in the space between its buttons, as on the web. Before, it was centered in the window. With buttons on one side only, the title moves a little toward the other side.

Web, macOS and Windows also show the header's `subtitle` when `largeTitle` is off.

The `badge` of a header button or a tab is now its description for screen readers on web, macOS and Windows.
