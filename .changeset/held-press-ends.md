---
"@bake-native/core": patch
"@bake-native/react": patch
"@bake-native/octane": patch
---

Two repairs for a button that is held. A button that becomes disabled while it is held no longer runs `onLongPress`. On native targets, a long press whose finger lifts outside the button no longer swallows the next press by a key or a screen reader.
