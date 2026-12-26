---
'@bake-native/core': patch
---

Android apps using Kotlin 2.0 could not compile with the runtime AAR because its WebSocket library pulled in the Kotlin 2.2 standard library. The runtime now uses OkHttp 4.12.0. On a network with a broken IPv6 route, a WebSocket can take longer to open because this version tries addresses one at a time. `fetch` and images use the HTTP client of Android and do not change.
