---
"bake-native": minor
"@bake-native/compiler": minor
---

**Breaking change.** `bake build`, `bake check` and `bake dev` report an error, `first-screen-empty`, when a baked first screen is one color from edge to edge in light or in dark mode: no text, no field, no native view, and no SVG shape or box in another color than what is behind it. An image alone does not count, because it is decoded later. A build that passed before can fail now. To repair it, show something at once, for example text in the `Suspense` fallback (React) or the `@pending` branch (Octane), or set `bake: false` for that screen. The build cannot see what is inside a native view, so it counts each one that has a size. The check runs only in the build and adds nothing to the app.
