---
"@bake-native/core": patch
---

Android: a root that was loaded and then dropped is no longer kept in memory for 3 seconds by the clean-up of its prefetched requests, and the thread of that clean-up ends.
