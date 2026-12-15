# @bake-native/toolchain-darwin-arm64

## 0.8.1

### Patch Changes

- e580eab: `fetch`, streams, remote images and `wss://` WebSockets in the desktop hosts (macOS, Windows, Linux) now trust the certificates the operating system trusts. They verify through the OS (CryptoAPI on Windows, Security.framework on macOS, the system roots on Linux) instead of a copy of its root store taken at startup. On Windows that copy missed roots Windows installs only when a connection asks for them, so `fetch('https://example.com/')` failed with `invalid peer certificate: UnknownIssuer` while curl and Node got 200. Certificate checks stay strict: a wrong host name or an expired certificate is still rejected.
- e580eab: HTTPS `fetch`, streams and remote images in the desktop hosts (Windows, macOS and Linux) no longer fail when a server's TLS handshake takes longer than 250 ms. Such requests failed with `write request failed: ... (os error 10060)` on Windows and a would-block error elsewhere, for example `https://badssl.com/` from Asia. The 250 ms is how often a request checks for abort. Like the web's `fetch`, a slow handshake or a slow read is now not an error by itself: only an `AbortSignal` or the request's own time limit ends the request. Aborting during the handshake still stops it within that interval.
- e580eab: Fix the `bake dev` error modal on Windows (#69):
  
  - The desktop host no longer cuts off the bottom of a `position: fixed` modal dialog. A modal covers the whole window, title bar included, but a fixed box was clipped to the page area below the title bar, so the modal's last 34px never painted. In the error modal that hid the Copy for AI, Reload and Dismiss buttons.
  - The error modal no longer claims "App state kept" after a render error no error boundary caught. React unmounts the app in that case, so Dismiss shows an empty window. The modal now says "App unmounted" until an update renders the app again.
- e580eab: Print JS errors and console output from release macOS and Windows apps. The desktop host kept every `console.*` line and uncaught error in memory, so a release app printed nothing and its crash stack could not reach `bake symbolicate`. It now writes them to stderr, and on macOS also writes errors to the unified log (`log stream --process <App>`), which catches apps started from Finder or `bake run mac --release`. A release core also logs unhandled promise rejections as `Uncaught (in promise) <stack>` on every platform, where before they were dropped.

## 0.8.0

No changes in this release.

## 0.7.2

No changes in this release.

## 0.7.1

No changes in this release.

## 0.7.0

No changes in this release.

## 0.6.0

No changes in this release.

## 0.5.0

No changes in this release.

## 0.4.0

No changes in this release.

## 0.3.0

No changes in this release.

## 0.2.0

No changes in this release.

## 0.1.0

### Patch Changes

- 96eec81: Convert all internal `.mjs` sources to `.ts`, make all workspace manifests and `tsdown` build outputs pure ESM `.js` (keeping the IIFE transform at the Hermes boundary), upgrade TypeScript to 7 with `tsrs`, and add `oxlint`, `oxfmt`, and Nx workspace orchestration.
