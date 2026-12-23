---
'@bake-native/core': patch
---

On Android, a root that something else moves (a list, a bottom sheet, a sliding screen) no longer changes its page while it moves. When it rests, it hears once of the bars that cover it. A keyboard that opens during the movement gets its right height at rest too. The first picture of a bottom sheet already has the space of its real place.
