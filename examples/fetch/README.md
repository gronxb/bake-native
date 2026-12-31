# examples/fetch

`fetch` from one source on the web and on native: `src/App.tsrx` loads a JSON list from
a local test server and renders it, and shows a timeout (`AbortSignal.timeout`), an HTTP error and
a cancel. The errors are the web's: `TypeError` for a network error, `DOMException`
`AbortError` / `TimeoutError` for an abort / timeout.

```sh
node packages/cli/dist/bake.js build --root examples/fetch --target web
node examples/fetch/server.ts                 # http://127.0.0.1:8787 (JSON, and the web build at /)
```

With the server running, open http://127.0.0.1:8787/ or the native app and press each button:

| button | web (Chromium) | Windows | iOS, macOS |
|---|---|---|---|
| Load | `Loaded 5 items`, Apple 1 ... Elderberry 5 | same | same |
| Timeout (`/slow`, 300 ms) | `TimeoutError: signal timed out` | same | same |
| 404 | `Error: HTTP 404 Not Found` | same | same |
| Load, server stopped | `TypeError: Failed to fetch` | `TypeError: Failed to fetch: cannot connect (WinHTTP 12029)` | `TypeError: Failed to fetch: cannot connect (NSURLError -1004)` |

Android (`HttpURLConnection`, `native/android/bakenative/.../BakeNet.kt`): the app uses `http://10.0.2.2:8787` there (the
emulator's address of the machine's loopback); a debug build has to allow cleartext
to it. No E2E test covers this example.

Same results as the table above. A stopped server is `TypeError: Failed to fetch: cannot connect (...)`
on a device; on the emulator it is `TypeError: Failed to fetch: timed out (failed to connect to
/10.0.2.2 (port 8787) ... after 60000ms)`, because the emulator's NAT leaves a connect to a closed host
port pending instead of refusing it.
