---
"@bake-native/react": minor
"@bake-native/compiler": patch
"@bake-native/core": patch
"bake-native": patch
---

Remove all third-party UI library compat and stand-in modules (`packages/react/src/compat/*` and `packages/react/src/radix/*`, build-time third-party import substitution in `@bake-native/react/compiler`, `cmdk-*` core attributes, and `react-native-module` rule) and enforce the no-third-party-compat repository rule.
