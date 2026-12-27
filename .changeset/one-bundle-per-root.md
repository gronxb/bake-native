---
"@bake-native/core": patch
---

A second `loadBundle` call on a root whose app already runs does nothing on iOS and Android, and logs one warning. Before, it added the first screen of the second bundle to the running app and changed the size of its page. Create a new root view to load another bundle.
