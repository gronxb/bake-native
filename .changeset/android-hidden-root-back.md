---
"@bake-native/core": patch
---

Android: a root in a Fragment that the host has hidden no longer takes Back. The event goes to the visible root with the last pushed screen, and then to the host.
