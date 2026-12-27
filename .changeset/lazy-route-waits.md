---
"@bake-native/core": minor
"@bake-native/router-core": minor
"@bake-native/react-router": minor
"@bake-native/octane-router": minor
"bake-native": minor
---

A route with `lazy` opens when its component has loaded. Until then the current screen stays. Before, the web showed an empty screen in React, and the navigation failed in Octane.

- Navigations that you call together, such as `push` and then `replace`, are shown together. A later navigation replaces one that still loads, so a double tap opens one screen. Going back drops it.
- `setScreenGroup` switches at once. If the first route of the new group has `lazy`, it is empty until it has loaded.
- A native React app whose first route loads with `import('./Home').then(...)` starts with its content. Before, its baked first screen had no text.
- `@bake-native/octane-router` has the type of `lazy` in `route()`.
- **Breaking change.** A native app mounts when its first route has loaded. A first route with `bake: false` that waits for a timer or a request mounts the app later, and taps before that are lost.
- **Breaking change.** A route that does not load no longer reaches an error boundary in React. The current screen stays, and an uncaught error names the route. On the web the next navigation tries again. On native, a file that threw while loading does not run again until the app restarts.
- **Breaking change.** `bake build` stops when a baked route waits for a timer or a request before its component is there, or does not load. Set `bake: false` on the route. Before, it was baked empty.
