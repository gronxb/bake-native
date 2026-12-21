---
"create-bake-app": patch
"bake-native": patch
---

Use lowercase primitive tags in React and Octane starters. `bake migrate-primitives` now converts HTML and imported primitive components to these tags, removes unused imports, and preserves generic lists and browser-only files.
