---
'@bake-native/core': patch
'@bake-native/react': patch
'@bake-native/octane': patch
---

On the web, a `List` that got rows above while it was scrolled does not move its rows in the document at the top while one of them has the focus, a text selection or a press. A syllable that is being typed goes on, the selection stays, and the click arrives. The next scroll or render after that puts the rows in order.
