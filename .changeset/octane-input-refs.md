---
'@bake-native/core': patch
'@bake-native/octane': patch
'@bake-native/react': patch
---

Octane TextInput now forwards object and callback refs for single-line and multiline fields. React and Octane share the same TextInputHandle type for focus and blur.
