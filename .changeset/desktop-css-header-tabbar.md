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

Sizes that change on macOS and Windows:

| Part | Before | Now |
|---|---|---|
| Header: large title | 26 px | 28 px |
| Header: subtitle | 11.5 px | 12 px |
| Header: text button | 13.5 px, medium weight | the page's text size and weight |
| Header: icon | 20 px | 24 px |
| Badge in a header | 10.5 px, bold | 11 px, normal weight |
| Tab bar on macOS: height | 50 px | 57 px, or 45 px with `labeled={false}` |
| Tab bar on macOS: icon | 22 px | 24 px |
| Tab bar on macOS: badge | 10.5 px, bold | 11 px, normal weight |
| Tab bar on macOS: label of the selected tab | semibold | normal weight |
| Tab bar on Windows, with React: label | 14 px | 11 px |

A class of your app now wins over the CSS of both bars on macOS and Windows, wherever its stylesheet stands, as on the web. If one of your classes has the name of a part, such as `.bake-ui-header-title`, check how the bar looks.

In dark mode the buttons of a header are now `#0a84ff` on web, macOS and Windows. Before, they were `#007aff` on the web and another color on macOS and Windows. Set `tintColor` to choose your own.

On macOS and Windows a header's title is now centered in the space between its buttons, as on the web. Before, it was centered in the window. With buttons on one side only, the title moves a little toward the other side.

Web, macOS and Windows also show the header's `subtitle` when `largeTitle` is off.

The `badge` of a header button or a tab is now its description for screen readers on web, macOS and Windows.

The title of a header is a heading of level 1 for screen readers on the web too, as on macOS and Windows. A header without a title has no heading.
