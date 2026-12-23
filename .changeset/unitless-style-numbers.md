---
'@bake-native/compiler': patch
---

Accept a number such as `aspectRatio: 2` in a style object. The build read it as `2px` and refused it on native targets. In Octane the same is fixed for `scale`, `tabSize`, `gridArea`, `gridRow` and `gridColumn` with their start and end forms.
