---
"@bake-native/core": patch
---

On iOS, Android, macOS and Windows, `fetch` with `redirect: 'error'` or `'manual'` ignored the option; the request followed the redirect. Now `'error'` stops at the first redirect and rejects with a `TypeError`, and no other address sees the request. `'manual'` rejects with a `TypeError` before anything is sent, because native targets do not support it yet.

Rebuild the native app. In an app from before this release, `redirect: 'error'` rejects with a `TypeError` that says the installed app is too old, and nothing is sent.
