---
"@bake-native/core": patch
"@bake-native/react": patch
"@bake-native/octane": patch
---

Preserve data attributes on native primitives and allow React Pressable elements to be cloned with their own props. React and Octane now preserve supported inline CSS custom properties, including case-sensitive names and unitless numbers. Development reports unsupported values and release omits them. Native CSS lint rejects top-level exclamation marks and malformed URL tokens in custom property values.
