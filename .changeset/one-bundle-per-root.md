---
"@bake-native/core": patch
---

A root view takes one bundle. On iOS and Android, a second `loadBundle` call after the first screen shows, or after JavaScript starts, does nothing and logs one warning. Before, it added the first screen of the second bundle to the page of the first. To load another bundle, create a new root view.
