---
"@bake-native/core": patch
"bake-native": patch
---

A clock or random value that a module reads while it loads can no longer reach `frame.baked` in an Octane app, and neither can the build machine's time zone. A React app whose packages read such a value without showing it (`dayjs`, `lodash`, `react-intl`) now builds. In both renderers the build prepares the first screen again with other values and reports only a read that changes it, with the package and the app file that imports it.
