---
"@bake-native/core": minor
"@bake-native/router-core": minor
"@bake-native/react-router": minor
"@bake-native/octane-router": minor
"bake-native": minor
---

A route with `lazy` opens when its component has loaded. Until then the current screen stays. Before, the web showed an empty screen in React, and the navigation failed in Octane.

- Navigations that you call together, such as `push` and then `replace`, are shown together. A later navigation replaces one that still loads, so a double tap opens one screen. Going back drops it.
- `setScreenGroup` always leaves the screens of the old group, also when the first route of the new one does not load.
- A native app whose first route loads with `import('./Home').then(...)` starts with its content. Before, its baked first screen had no text.
- **Breaking change.** In React, a route that does not load no longer reaches an error boundary. The current screen stays, and an uncaught error names the route. The next navigation loads it again.
- **Breaking change.** `bake build` stops when a baked route waits for a timer or a request before its component is there, or does not load. Set `bake: false` on the route. Before, it was baked empty.
