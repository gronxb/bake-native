---
"@bake-native/core": patch
---

Expose iOS touch history through `getCoalescedEvents()` so pointer handlers can measure a flick after a delayed frame without extra move callbacks.
