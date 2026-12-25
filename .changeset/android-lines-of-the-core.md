---
"@bake-native/core": patch
---

On Android, a text with `letter-spacing` has the lines that its box was made for. A text that needed two lines could be drawn on one, and a text of one line in a higher box could be broken. In a one-line box of fixed size, a text with `letter-spacing` that is 0.05 to 3 dp too wide now breaks or ends in "…"; it used to stay whole.
