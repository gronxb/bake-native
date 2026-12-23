---
"@bake-native/core": patch
"@bake-native/react": patch
"@bake-native/octane": patch
"bake-native": patch
---

Give the web `Header` the height the desktop hosts use: 44 px, and 56 px with `largeTitle`. Before, its padding, buttons, border and the page's line height made it 45 to 63 px high, and a long title wrapped onto more lines; it is now cut with an ellipsis. In an Octane app that uses `Header` without another component of `@bake-native/octane/ui`, the web header now has its background and bottom border.
