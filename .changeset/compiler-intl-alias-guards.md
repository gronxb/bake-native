---
'@bake-native/compiler': patch
---

Respect feature-test positions and `const` alias resolution (e.g. `const intl = globalThis.Intl; intl?.Segmenter ? new intl.Segmenter(...) : fallback`) in `intl-unsupported` and fail-closed polarity guard analysis.
