---
"@bake-native/react": patch
---

React JSX takes a component that the build cannot read: one that a function returns (`const Card = withTheme(View)`), one from a hook or a table, a member such as `<Stack.Screen>`, and one passed as a prop. `bake build` refused these before, although `createElement` took the same component. When the value turns out to be a host tag that is not supported, creating the element is still an error, and the error names the place in your source. Build errors from React files that use lowercase tags also name the right line now.
