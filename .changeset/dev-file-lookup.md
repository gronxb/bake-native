---
'bake-native': patch
---

`bake dev -t web` starts faster on a large app. It asked the disk for every name an import can mean (`Screen.web.tsx`, `Screen.tsx`, `Screen/index.tsx`, …); now it lists each folder once per build. In an app with 1,272 source files, the first build went from 218 to 163 seconds. A platform file that you add or delete still counts from the next build on.
