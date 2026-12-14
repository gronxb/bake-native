---
"@bake-native/screens": minor
"@bake-native/router-core": minor
"@bake-native/react-router": minor
"@bake-native/octane-router": minor
"@bake-native/core": minor
"bake-native": minor
---

Migrate all react-native-screens v5 stack animations (`default`, `none`, `fade`, `fadeFromBottom`, `fadeFromTop`, `slideFromRight`, `slideFromLeft`, `slideFromBottom`, `slideFromTop`, `iosFromRight`, `iosFromLeft`) onto BakeNative's unified `{ template, context }` transition interface alongside `zoom`, with strict discriminated-union TypeScript types (`duration`, `easing`, `distance`, `replaceAnimation`), atomic single-transition `replace()`, Android predictive-back seeking (`isSeekingSupported()`), and iOS interactive edge-swipe back for custom transitions.
