---
'@bake-native/octane': patch
'@bake-native/core': patch
---

Lists made with `createOctaneSignalAdapter` show the right rows from the first screen on: a row that the native list picked while the page was first put on the screen was lost before. A handler that runs while the page is being updated no longer starts a second update inside the first.
