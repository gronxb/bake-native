---
'@bake-native/core': patch
---

Fix an Android memory leak: closing a root during a screen transition kept the root and its activity in memory.
