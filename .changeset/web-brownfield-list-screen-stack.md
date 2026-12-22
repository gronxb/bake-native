---
"@bake-native/core": patch
"@bake-native/react": patch
"@bake-native/octane": patch
---

On the web, `<List>` without a `style` prop now discovers and listens to its active vertically scrolling ancestor (re-resolving as list height or container size changes and falling back to `window` for full-page apps), and `<ScreenStack>` fills definite-height host containers with `height: 100%` instead of overflowing to `100vh`. For existing full-page web apps whose `<ScreenStack>` falls back to viewport height, it now subtracts a sibling `.bake-ui-tabbar-space` (`calc(100vh - <tabbar>)`) when a tab bar is present.
