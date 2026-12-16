# examples/fetch

`fetch` from one source on the web and on native: `src/App.tsrx` loads a JSON list from
a local test server and renders it, and shows a timeout (`AbortSignal.timeout`), an HTTP error and
a cancel. The errors are the web's: `TypeError` for a network error, `DOMException`
`AbortError` / `TimeoutError` for an abort / timeout.

```powershell
node packages/core/bake.ts build --target web,windows --root examples/fetch
node examples/fetch/server.ts                 # http://127.0.0.1:8787 (JSON, and the web build at /)

# web: open http://127.0.0.1:8787/
# Windows (WinHTTP):
bake-windows-demo.exe --hbc examples\fetch\dist\windows\app.hbc --no-snapshot --click Load --expect 'Apple 1' --exit
```

macOS (URLSession, `native/apple/Runtime/NetTransport.swift`), with the server running:

```sh
node packages/core/bake.ts build --root examples/fetch --target mac --bake
swift build -c release --package-path tools/bake-mac
$(swift build -c release --package-path tools/bake-mac --show-bin-path)/bake-mac-check examples/fetch/dist/mac \
  --click 'Load=Loaded 5 items' --click 'Timeout=TimeoutError' --click '404=HTTP 404'
# mock routes (inspect net), no server needed:
  --inspect '{"query":"net","op":"route","match":{"url":"*/items.json*"},"fulfill":{"json":{"items":[]}}}' --click 'Load=Loaded 0 items'
```

| button | web (Chromium) | Windows | iOS, macOS |
|---|---|---|---|
| Load | `Loaded 5 items`, Apple 1 ... Elderberry 5 | same | same |
| Timeout (`/slow`, 300 ms) | `TimeoutError: signal timed out` | same | same |
| 404 | `Error: HTTP 404 Not Found` | same | same |
| Load, server stopped | `TypeError: Failed to fetch` | `TypeError: Failed to fetch: cannot connect (WinHTTP 12029)` | `TypeError: Failed to fetch: cannot connect (NSURLError -1004)` |

Android (`HttpURLConnection`, `native/android/bakenative/.../BakeNet.kt`): the app uses `http://10.0.2.2:8787` there (the
emulator's address of the machine's loopback); `examples/android`'s debug build allows cleartext
to it (`app/src/debug/res/xml/network_security_config.xml`). No E2E test covers this example on
Android today; with the server running, open the app and press each button by hand.

Same results as the table above. A stopped server is `TypeError: Failed to fetch: cannot connect (...)`
on a device; on the emulator it is `TypeError: Failed to fetch: timed out (failed to connect to
/10.0.2.2 (port 8787) ... after 60000ms)`, because the emulator's NAT leaves a connect to a closed host
port pending instead of refusing it.
