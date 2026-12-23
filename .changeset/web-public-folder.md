---
"bake-native": patch
"@bake-native/bundler-vite": patch
---

`bake build -t web` now copies the app's `public/` folder, which `bake dev` already served. The app's own `vite.publicDir` is used in its place, and a public file with the name of an output file, such as `index.html`, stops the build. `bake dev` also serves public files added while it runs.
