---
"@bake-native/core": minor
"@bake-native/router-core": minor
"@bake-native/react-router": minor
"@bake-native/octane-router": minor
---

A route with `lazy` opens when its component has loaded. Until then the current screen stays. Before, the web showed an empty screen in React, and the navigation failed in Octane.

- Navigations that you call together, such as `push` and then `replace`, are shown together. A later navigation replaces one that still loads, so a double tap opens one screen. Going back drops it.
- **Breaking change.** In React, a route that does not load no longer reaches an error boundary. The current screen stays, and an uncaught error names the route. The next navigation loads it again.
