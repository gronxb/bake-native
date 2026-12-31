---
"@bake-native/core": patch
---

On iOS a page of a `ScreenStack` without a `<Header>` has no empty navigation bar any more, and a page that opens over one with a `<Header>` no longer keeps its bar. A page starts where its bar ends, also in a stack that starts below the top of the window. On a host that sets `syncsHostSystemChrome`, the bar's buttons are white over a dark page that was opened over another page too. A page that was opened over a dark page keeps the tint of its own `<Header>` after the transition.
