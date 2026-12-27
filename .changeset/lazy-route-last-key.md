---
"bake-native": patch
---

Two repairs for a route with `lazy` on native targets:

- The build no longer stops with "could not evaluate the initial native bundle for the layout check: Unexpected token ')'" when `lazy` is the last option of the route.
- `lazy: () => import('./About').then((m) => ({ default: m.About }))` no longer calls `.then` on the loaded module, which failed when the route opened.
