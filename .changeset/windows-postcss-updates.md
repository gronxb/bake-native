---
'@bake-native/bundler-vite': patch
---

On Windows, changing a source file scanned by PostCSS now refreshes the stylesheet in the browser. The dev server uses Vite's forward-slash paths when it looks up and invalidates modules.
