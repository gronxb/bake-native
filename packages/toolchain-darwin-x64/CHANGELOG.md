# @bake-native/toolchain-darwin-x64

## 0.9.0

### Patch Changes

- 50aa659: Fix the `bake dev` error modal on iOS, Android, macOS and Windows in apps whose CSS resets every element, such as Tailwind's Preflight in shadcn/ui apps and `create-bake-app`'s shadcn templates. The app's CSS removed the modal's padding and changed its line height, so its layout collapsed. The modal now renders in its own style scope, the native counterpart of the shadow root it uses on the web: only its own stylesheet applies and it inherits nothing from the app, so it looks the same whatever CSS the app ships.
- bf7b1df: `console.log` in a native app (iOS, Android, macOS, Windows) and in its Web Workers now prints objects, arrays, `Map`/`Set`, errors and other values readably in the `bake dev` / `bake run` terminal, like Node's `util.inspect`, instead of `[object Object]`. `console.log('worker reply', { digest: 'ab12', rounds: 3 })` prints `worker reply { digest: 'ab12', rounds: 3 }`. The output stays on one line and is bounded: depth 2, 100 items per container, `[Circular]` for cycles, and getters are shown as `[Getter]` without running them. Errors print their stack. Numbers print in full (`1234567`, not `1.23457e+06`) and BigInts keep their `n`. Strings are printed unchanged.

## 0.8.1

### Patch Changes

- e580eab: `fetch`, streams, remote images and `wss://` WebSockets in the desktop hosts (macOS, Windows, Linux) now trust the certificates the operating system trusts. They verify through the OS (CryptoAPI on Windows, Security.framework on macOS, the system roots on Linux) instead of a copy of its root store taken at startup. On Windows that copy missed roots Windows installs only when a connection asks for them, so `fetch('https://example.com/')` failed with `invalid peer certificate: UnknownIssuer` while curl and Node got 200. Certificate checks stay strict: a wrong host name or an expired certificate is still rejected.
- e580eab: HTTPS `fetch`, streams and remote images in the desktop hosts (Windows, macOS and Linux) no longer fail when a server's TLS handshake takes longer than 250 ms. Such requests failed with `write request failed: ... (os error 10060)` on Windows and a would-block error elsewhere, for example `https://badssl.com/` from Asia. The 250 ms is how often a request checks for abort. Like the web's `fetch`, a slow handshake or a slow read is now not an error by itself: only an `AbortSignal` or the request's own time limit ends the request. Aborting during the handshake still stops it within that interval.
- e580eab: Fix the `bake dev` error modal on Windows (#69):
  
  - The desktop host no longer cuts off the bottom of a `position: fixed` modal dialog. A modal covers the whole window, title bar included, but a fixed box was clipped to the page area below the title bar, so the modal's last 34px never painted. In the error modal that hid the Copy for AI, Reload and Dismiss buttons.
  - The error modal no longer claims "App state kept" after a render error no error boundary caught. React unmounts the app in that case, so Dismiss shows an empty window. The modal now says "App unmounted" until an update renders the app again.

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
