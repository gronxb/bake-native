---
"@bake-native/core": patch
---

Screen readers now get the new name of a button, link or heading after each change of the text inside it: a text that is added, removed, hidden or moved, a new `aria-label` or `alt`, and `text-transform`. Before, they kept the old name when the change was more than one level below the button.
