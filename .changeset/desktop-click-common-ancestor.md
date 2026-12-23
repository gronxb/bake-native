---
"@bake-native/core": patch
---

On Windows and macOS a mouse click now goes where a browser sends it: to the nearest common ancestor of the pressed and the released element. A click is no longer lost when the mouse moves more than 6 px inside a button, and a button that was not pressed is no longer clicked when the mouse is released on it. Text selected with the mouse in a text field stays selected after the release.
