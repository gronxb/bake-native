---
"@bake-native/react": patch
---

On Windows, `bake build` of a React app no longer refuses an app without errors when the path of the project or of the output folder is written in another case than on the disk, such as `c:\app\dist` for `C:\app\dist`. This hit web builds of apps with a native view from `bake native view gen`, and windows builds of apps that npm installed.
