---
"bake-native": patch
---

Repeated imports of a native lazy chunk that failed during initialization now reject with the original error instead of returning partial exports.
