---
'@bake-native/core': patch
---

The accessible name of a button, link, heading or label no longer gets a space inside a word that has a second style, such as "un**believ**able". Separate boxes still get a space between them, as in Chromium. Options, tooltips, `menuitemcheckbox` and `menuitemradio` now give iOS and Android the name from their content.
