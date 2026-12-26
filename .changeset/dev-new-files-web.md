---
'bake-native': patch
'@bake-native/bundler-vite': patch
---

`bake dev` keeps the page of the web target when you add a file, also when the same save imports it. Before, every new or deleted file compiled the whole app again and reloaded the page, which lost the state of the screen. Now only the modules that the file changes are compiled: those with an import that leads to another file, those with an `import.meta.glob` pattern that matches other files, and the stylesheets.

A change to `paths` in `tsconfig.json` now reaches the running web target. Before, it needed a restart.
