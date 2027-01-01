---
"@bake-native/compiler": patch
---

On Windows, builds that use the FormatJS `Intl` library no longer stop with `tar: Cannot open` when GNU tar, for example from Git Bash, comes first on `PATH`.
