---
'bake-native': patch
---

`bake package desktop --target windows` and `bake run windows` no longer fail with a raw `EPERM` when the previous build's exe is still running. Before building, they stop and name the running exe and its process ID, and tell you to close it. If the app is started again while a build runs, the new build is still published and the leftover folder is reported as a warning instead of an error.
