---
"bake-native": minor
"@bake-native/compiler": minor
"@bake-native/react": minor
---

**Breaking change.** `bake build` and `bake check` report an error, `first-screen-empty`, when nothing on a baked first screen can show on any device, for example an empty `Suspense` fallback. `bake dev` reports it only for a React app. A build that passed before can fail now. To repair it, show something at once, such as text in the `Suspense` fallback (React) or the `@pending` branch (Octane), or set `bake: false` for that screen. If the screen is empty on purpose, set the new option `allowEmptyFirstScreen: true` in `bake.config.ts`: it turns off this check and changes nothing else. A React app whose root renders nothing, or a `Suspense` with `fallback={null}` at its root, builds with it too. A screen passes when the build is not sure: one with an image, a native view, an animation, a border, a box in a system color, content that only an `@media` rule shows, or a value that only the running app knows. The build does not look at sizes and places, so text under another box passes too. The check runs only in the build and adds nothing to the app.
