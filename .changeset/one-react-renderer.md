---
"@bake-native/react": minor
"@bake-native/core": minor
"@bake-native/octane": patch
"@bake-native/testing-react": patch
---

**Breaking:** remove the `@bake-native/react/signal` entry and its alternate reconciler. Import `List` from `@bake-native/react`. Custom Node hosts and the React testing utilities can use `reactRenderer.createRoot(driver, options)` from `@bake-native/react/renderer`. Native bundles still use `mount(App)` from that entry.

React and Octane now route native Modal close requests through `onRequestClose` even when it is the only handler. The Modal stays open until the app changes `visible`.

A native Switch now keeps an explicit `value={false}` when `aria-checked` is true. Removing the value lets the accessibility attribute take effect again.

**Breaking:** an app-registered custom view (type ID 100 or above) no longer receives the top-level `points` prop. Put the data in `customPayload` and read it there in the native view: `<CustomView customTypeId={100} points={data} />` becomes `<CustomView customTypeId={100} customPayload={{ points: data }} />`. The old form is an error that names `customPayload`: in the build where the type ID is visible, otherwise in development. The built-in Chart still accepts `points`.
