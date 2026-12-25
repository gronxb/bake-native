---
'bake-native': patch
'@bake-native/bundler-vite': patch
---

The runtime now loads before your app's code in every native app. In an app with installed packages, the modules of the app and its libraries ran first, so a module that read `EventTarget`, `Headers` or another global of the runtime while it loaded did not find it. A first screen that fails to load is now reported with the file and line of the error.
