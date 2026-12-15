---
'bake-native': patch
'@bake-native/core': patch
---

The `bake dev` error screens (the native modal, the web overlay and the page a failed first web build shows) are easier to read. The error message is now the largest text, one color marks the kind of error and the failing line, and the brand bar, badges, boxed sections and orange "Copy for AI" button are gone. The three actions are now equal: Copy error (still copies a Markdown prompt for a coding agent), Reload and Dismiss. The web overlay follows the system light or dark setting and no longer has its own theme button.
