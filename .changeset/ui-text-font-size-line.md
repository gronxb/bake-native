---
'@bake-native/react': patch
'@bake-native/octane': patch
---

A Universal UI `Text` whose `textStyle` sets `fontSize` without `lineHeight` gets a line 4/3 of that size on web, Android and Windows, instead of the default 20px line. A large label's box now fits its text, so `Row` and `Column` `alignment` line it up with its siblings.
