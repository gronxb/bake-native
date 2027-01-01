---
"bake-native": minor
"@bake-native/compiler": minor
---

**Breaking change.** `bake build`, `bake check` and `bake dev` report an error, `first-screen-empty`, when nothing on a baked first screen can show on any device, for example an empty `Suspense` fallback. A build that passed before can fail now. To repair it, show something at once, such as text in the `Suspense` fallback (React) or the `@pending` branch (Octane), or set `bake: false` for that screen. If the screen is empty on purpose, set the new option `allowEmptyFirstScreen: true` in `bake.config.ts`: it turns off this check and changes nothing else. A screen passes when the build is not sure: one with an image, a native view, an animation, content that only an `@media` rule shows, or a value that only the running app knows. The build does not look at sizes and places, so text under another box passes too. The check runs only in the build and adds nothing to the app.
