---
'bake-native': patch
---

`bake dev` on web no longer reports a save as shown while the page still has the text of the save before it. This could happen when a save that changed nothing on the page was followed at once by another one.
