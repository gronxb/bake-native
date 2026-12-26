---
'bake-native': patch
---

`bake dev -t web` asks the disk far less often on a large app. An import can mean many names (`Screen.web.tsx`, `Screen.tsx`, `Screen/index.tsx`, …), and it asked for every one of them; now it lists each folder once per build. In an app with 1,272 source files, the first page took about 6,600 disk requests instead of about 258,000. A platform file that you add or delete still counts from the next build on.
