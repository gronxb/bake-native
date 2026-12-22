---
"@bake-native/core": patch
"@bake-native/compiler": patch
"@bake-native/react": patch
"@bake-native/octane": patch
"bake-native": patch
---

Unify build-time inline style validation and native Signal runtime style encoding behind a single source of truth (`inline-style-contract`), fail closed on unencodable inline styles at build time and in development (while ignoring only the invalid declaration in production), fix `grad` angle parsing, non-finite numeric dimension corruption, and lenient `textDecoration` parsing, route `isolation` and `boxShadow` via inline CSS text, and fix native `KeyboardToolbar` and `Modal` inline styles.
