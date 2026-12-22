---
"@bake-native/react": minor
"@bake-native/core": minor
"@bake-native/octane": patch
"@bake-native/testing-react": patch
---

Remove the `@bake-native/react/signal` entry and its alternate reconciler. Import `List` from `@bake-native/react`. Custom Node hosts and the React testing utilities can use `reactRenderer.createRoot(driver, options)` from `@bake-native/react/renderer`. Native bundles still use `mount(App)` from that entry.

React and Octane now route native Modal close requests through `onRequestClose` even when it is the only handler. The Modal stays open until the app changes `visible`.

A native Switch now keeps an explicit `value={false}` when `aria-checked` is true. Removing the value lets the accessibility attribute take effect again.

Remove the top-level `points` prop for app-registered custom views. Pass that data in `customPayload`. The built-in Chart still accepts `points`.
