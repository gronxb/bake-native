---
"@bake-native/react": patch
---

Load `@bake-native/react/ui` in plain Node so `@bake-native/testing-react` renders the router starter's `<Header />` without a Vitest config. Under the `node` export condition the entry skips the `ui.css` import (bundlers still load it), and the components read the build target from `__BAKE_TARGET__` behind a `typeof` guard instead of `import.meta.env`, which Node leaves undefined. Native and web bundles are unchanged byte for byte.
