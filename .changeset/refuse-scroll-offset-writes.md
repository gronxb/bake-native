---
"@bake-native/compiler": patch
---

Refuse writing `scrollTop` or `scrollLeft` on an event's element in a native build, in React and Octane. The error names `scrollTo`, which scrolls on every target.
