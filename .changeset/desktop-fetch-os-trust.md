---
'@bake-native/toolchain-win32-x64': patch
'@bake-native/toolchain-darwin-arm64': patch
'@bake-native/toolchain-darwin-x64': patch
'@bake-native/toolchain-linux-x64': patch
---

`fetch`, streams, remote images and `wss://` WebSockets in the desktop hosts (macOS, Windows, Linux) now trust the certificates the operating system trusts. They verify through the OS (CryptoAPI on Windows, Security.framework on macOS, the system roots on Linux) instead of a copy of its root store taken at startup. On Windows that copy missed roots Windows installs only when a connection asks for them, so `fetch('https://example.com/')` failed with `invalid peer certificate: UnknownIssuer` while curl and Node got 200. Certificate checks stay strict: a wrong host name or an expired certificate is still rejected.
