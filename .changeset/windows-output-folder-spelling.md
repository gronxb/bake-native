---
"@bake-native/react": patch
---

On Windows, `bake build -t web` of a React app no longer refuses an app without errors when the output folder is written in another case than on the disk, such as `c:\app\dist` for `C:\app\dist`.
