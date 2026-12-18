---
"@bake-native/core": patch
"@bake-native/react": patch
"bake-native": patch
---

Detect render errors caught by ErrorBoundaries (React `getDerivedStateFromError` / `componentDidCatch` and Octane `@try`/`@catch`) during first-frame `.baked` pre-rendering instead of silently baking the error fallback UI. Checked first-frame bakes now fail closed with the source location, boundary name, and caught error message, and unbaked previews skip emitting `frame.baked` with an explicit build warning.
