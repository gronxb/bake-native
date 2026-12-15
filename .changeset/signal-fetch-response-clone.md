---
'@bake-native/core': patch
---

Add `Response.clone()` to `fetch` on native signal hosts (iOS, Android, macOS, Windows). Responses were plain objects without `clone()`, so `res.clone()` threw `TypeError`, and DevTools and `bake cdp network --body` never captured response bodies on native because the dev network recorder reads them from a clone. A clone now tees the body stream, so both copies read every chunk, including streaming responses.
