---
"@bake-native/core": patch
---

A `<TabBar>` leaves the screen with a parent that gets `display: none`, on iOS and Android, and comes back with it. Before, the bar stayed at the bottom of the screen.
