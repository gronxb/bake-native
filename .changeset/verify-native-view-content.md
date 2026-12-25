---
"bake-native": patch
---

The layout dump of `bake inspect` lists the elements inside a custom native view, each with its own box. `bake verify` still treats such a view as one: it does not judge what is inside.
