---
"@bake-native/core": patch
---

macOS and Windows: `onScroll` of a `List` and a `ScrollView` also tells of a scroll that the app itself makes, and of a `List` that moves because its rows changed. Before, only the wheel and screen readers were told, so a "Scroll to end" button stayed on the page at its end. There is one event per drawn frame, with the last offset, as in browsers.
