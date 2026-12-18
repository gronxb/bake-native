---
"@bake-native/core": patch
"@bake-native/react": patch
"@bake-native/octane": patch
---

Emit a clear, deduplicated hydration mismatch warning (via `console.warn` and `__bakeReportWarning`) when the first-frame `.baked` snapshot differs from the initial client render in text content, element kind/custom type, missing baked nodes, or unclaimed baked siblings, while still self-healing to the live client render and staying silent when the baked frame matches.
