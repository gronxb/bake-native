---
'@bake-native/codegen': patch
---

Source-built macOS and Windows apps can now display frames from a native module that exports the four desktop surface functions. Put `// bake:desktop-surface-v1` on the first line of an implementation file for each desktop target and rebuild with the matching GPUI host. Modules without that header keep their existing registration.
