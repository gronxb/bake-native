---
'@bake-native/core': patch
---

A native app whose build did not see a use of `fetch`, for example because the code calls it as `this[name]`, has a small `fetch()` that sends text only. It sent a `Uint8Array`, a `Blob`, a `FormData` or another binary body as wrong text, without an error. Now it sends nothing, and its promise is rejected with a `TypeError` that says what to do: call `fetch` by its name. It also refuses `URLSearchParams`, because it cannot add their `Content-Type`.
