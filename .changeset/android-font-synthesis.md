---
"@bake-native/core": patch
---

Android: `font-synthesis: none` also holds in a text of several runs and in a font that draws characters the first font lacks. An `<em>` was slanted, and a regular Hebrew file next to a bold Latin one was drawn bold. When the first font had only a regular file, a real bold or italic file of a later font was not used either.
