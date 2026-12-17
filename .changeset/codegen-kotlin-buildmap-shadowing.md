---
"@bake-native/codegen": patch
---

Qualify Kotlin `toJS()` record and union field reads (`this@<Type>.<field>`) inside `buildMap` so `MutableMap` properties like `size`, `keys`, `values`, and `entries` cannot shadow spec fields such as `FileInfo.size` or `PickedDocument.size`.
