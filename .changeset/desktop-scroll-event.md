---
"@bake-native/core": patch
---

macOS and Windows: `onScroll` of a `List` and a `ScrollView` also tells of a scroll that the app itself makes, and of a `List` that moves because its rows changed. Before, only the wheel and screen readers were told, so a "Scroll to end" button stayed on the page at its end. There is one event per drawn frame, with the last offset, before the callbacks of `requestAnimationFrame`, as in browsers. A scroll that a layout makes is told in the next frame. A box that is no longer displayed tells 0.

iOS, Android, macOS and Windows: when an app scrolls several boxes together with a change of the page, they scroll in the order of the calls. On macOS and Windows `onScroll` comes in this order too. Before, the last one came first, and an animated one before all others.
