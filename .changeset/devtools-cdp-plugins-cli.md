---
"@bake-native/debugger-frontend": minor
"@bake-native/plugin-rozenite": minor
"@bake-native/core": minor
"bake-native": minor
---

Serve the real Chromium DevTools frontend (`js_app.html`) over HTTP via the zero-dependency `@bake-native/debugger-frontend` package with full 5-panel CDP support (Console, Sources, Network, Memory, Performance), introduce the vendor-neutral `BakePlugin` interface in `bake.config.ts`, extract Rozenite support into the optional zero-dependency `@bake-native/plugin-rozenite` package (`pluginRozenite()`), harden native CDP/bridge/tar security boundaries, and add the `bake cdp` CLI for full JSON inspection of live app state by coding agents.
