---
"@bake-native/bundler-vite": patch
---

`bake dev -t web` shows an Octane app whose packages lie outside the app folder: linked, or in a shared `node_modules` of a workspace. The server no longer loads files that the Octane compiler only watches, so it needs no access to more folders.
