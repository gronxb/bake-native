---
'@bake-native/toolchain-win32-x64': patch
'@bake-native/toolchain-darwin-arm64': patch
'@bake-native/toolchain-darwin-x64': patch
'@bake-native/toolchain-linux-x64': patch
---

HTTPS `fetch`, streams and remote images in the desktop hosts (Windows, macOS and Linux) no longer fail when a server's TLS handshake takes longer than 250 ms. Such requests failed with `write request failed: ... (os error 10060)` on Windows and a would-block error elsewhere, for example `https://badssl.com/` from Asia. The 250 ms is how often a request checks for abort. Like the web's `fetch`, a slow handshake or a slow read is now not an error by itself: only an `AbortSignal` or the request's own time limit ends the request. Aborting during the handshake still stops it within that interval.
