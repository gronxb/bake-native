---
"@bake-native/core": patch
---

A `<Switch>` on iOS takes the room that the system draws it in. The switch of iOS 26 is wider than the 51 × 31 px box it had before, so it covered the end of the text beside it. A `width` or `height` of your own still wins, and the web's switch keeps its size.
