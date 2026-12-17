---
"@bake-native/react": patch
---

Add opt-in strict host runtime mode (`globalThis.__bakeStrictHost === true` or `process.env.BAKE_STRICT_HOST === '1'`) to `@bake-native/react` so unsupported spread attributes fail closed with `bakeHostErrors` instead of being silently dropped and warned.
