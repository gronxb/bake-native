---
"@bake-native/core": patch
---

On iOS, scrolling or moving an embedded root in the host app no longer lays out its page on every step. The page keeps its safe-area insets on the way and takes the new ones once, when the root is at rest. A new size, a bar that shows or hides, and a move that UIKit animates still reach the page at once.
