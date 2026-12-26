---
"@bake-native/core": patch
---

On iOS, Android, macOS and Windows, `fetch` now keeps to the `redirect` option. Two things to know before you update:

- `redirect: 'manual'` was ignored, and the request followed the redirect. It now rejects with a `TypeError` before anything is sent, because native targets do not support it yet.
- Rebuild the native app. A bundle of this release in an app built with 0.13.0 rejects every request with `redirect: 'error'` with a `TypeError` that says the installed app is too old, and nothing is sent.

`redirect: 'error'` was ignored in the same way. It now stops at the first redirect and rejects with a `TypeError`, and no other address sees the request. Requests without the option are unchanged.
