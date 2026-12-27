---
"@bake-native/core": patch
---

iOS, Android, macOS and Windows: the ring around an element with keyboard focus has the shape it has in Chromium. Its white line no longer gets thin at round corners, a square box gets a ring with round corners, and the ring of a box with a border of 1 px or more on every side lies 1 px further in. `outline-offset` moves the ring, and its round corners grow with it. It also has Chromium's widths at display scales such as 125 % and 150 %. In a dark color scheme on Windows, the inner line is `#eeeeee` instead of white.
