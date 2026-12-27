---
"@bake-native/core": patch
---

A word that is wider than its `Text` sticks out whole also when the `Text` has a fixed width and a fixed height, as in Chromium. It was cut into pieces before, so a price in large text lost its last digits. A new text in such a box still runs no layout, unless the word sticks out and this changes how far something around it can scroll. A tab in a text whose lines the core breaks is as wide as `tab-size` says, and a new `tab-size` alone draws the text again.
