---
"@bake-native/core": patch
---

On Android, a text with `letter-spacing` has the lines that its box was made for. A text that needed two lines could be drawn on one, and a text of one line in a higher box could be broken. In a box of fixed width and height such a text now breaks as soon as it is too wide, as in Chromium. It used to stay on one line up to 3 dp.
