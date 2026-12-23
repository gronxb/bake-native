---
"@bake-native/core": patch
"@bake-native/react": patch
"@bake-native/octane": patch
"bake-native": patch
---

Give the web `Header` of React and Octane the height the desktop hosts use: 44 px, and 56 px with `largeTitle`. Before, its padding, buttons, border and the page's line height made it 45 to 63 px high, or more when a long title wrapped. A long title is now cut with an ellipsis.

Octane: the web `Header` now has its background and bottom border when the app uses no other component of `@bake-native/octane/ui`.

`bake build` refuses an unknown `systemImage` of a header item in every chunk of a native bundle. Before, it did not look at a chunk without the text "icon".
