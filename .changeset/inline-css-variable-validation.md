---
"@bake-native/compiler": patch
"@bake-native/core": patch
"@bake-native/react": patch
---

Validate inline style CSS custom property (`--*`) values at build time and runtime instead of silently dropping unreadable or unsupported values: emit static custom properties from `styleCss()` to `bake-css-lint` (including cross-source `var()` substitution checks), reject malformed syntax and unlowered/unsupported CSS functions in `bake-css`, and enforce the same checks in `checked-host` and `encodeExtraInlineCss`.
