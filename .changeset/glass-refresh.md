---
"@bake-native/core": patch
---

A `backdrop-filter` is drawn again only for a frame that changes something it can show. On iOS and Android every frame of any animation made a new blurred picture, so a spinner inside a glass card, or a closed menu that stays mounted at `opacity: 0`, cost a blur 60 times a second. Now a movement inside the glass costs none, and a glass in a box with `opacity: 0` has no picture until the box shows.
