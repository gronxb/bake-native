---
"bake-native": patch
"@bake-native/bundler-vite": patch
---

Web: a production build registers the web side of an app's native modules before any code of the app runs. In an app that loads parts of itself with `import()`, the bundler could move a screen into a file that ran earlier, and the page stayed empty with "native.<Name> is not available on web". An app with web modules now has one more JavaScript file, `web-modules-<hash>.js`.
