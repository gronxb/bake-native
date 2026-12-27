---
'@bake-native/core': patch
---

A `ScrollView` that is hidden while the user pulls it past its end comes back at its end, not past it.

In a right-to-left column, a child whose padding and border are wider than the column now sticks out on the left, as in a browser. Before, it stuck out on the right, where a `ScrollView` cannot scroll to it.
