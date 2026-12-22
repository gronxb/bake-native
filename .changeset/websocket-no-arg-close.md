---
"@bake-native/core": patch
---

Fix `WebSocket.close()` with no arguments on native hosts (iOS, Android, macOS, Windows) so it sends an RFC 6455 empty-body Close frame instead of failing with an `error` event and code `1006`, reporting `wasClean: true` and code `1005` on clean close.
