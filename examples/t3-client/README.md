# Thread Desk (`@bake-native/example-t3-client`)

A client for a running [T3 Code](https://github.com/pingdotgg/t3code) server, built with BakeNative for
macOS, Windows, iOS and Android. It is an engine test, not an official T3 Code app, and it is not
connected to T3 Tools Inc. Work in progress: [#1170](https://github.com/gronxb/bake-native/issues/1170).

The screens are our own. The connection and state code is T3 Code's (`client-runtime`, `contracts`,
`shared`; MIT, Copyright (c) 2026 T3 Tools Inc.). It has no published release, so a script fetches one
pinned commit into `vendor/`, which is not committed, with the licence text:

```sh
pnpm install
pnpm --filter @bake-native/example-t3-client run source
pnpm --filter @bake-native/example-t3-client run build:windows
```

Run `source` again after each `pnpm install`: it also links the packages into `node_modules`.

`patches/` holds `bake-allow` comments for library code that our build refuses although the app never
reaches it, or that asks correctly whether a global exists. One patch is more than a comment:
`decode-named-character-reference` names its file for native apps, because the native build takes the file
for browsers, which needs a `document`. Both are listed in #1170.

`npm test` pairs with a test server over real HTTP and WebSocket, in Node. The server is T3 Code's own
fake host behind a port; `npm run test-server` starts it for the app and prints a pairing link.

While it runs, a request makes something happen, for example
`curl "http://127.0.0.1:<port>/test/ask?id=cache&kind=questions"`: `ask` (kinds in
`test-server/sample-requests.ts`), `write`, `keep` (steps and outputs the server
holds until they are asked for; before the thread is opened), `rename`, `remove`, `refuse` (the next command) and `drop`
(the connection).

## Plain HTTP only in a debug build

A T3 Code server on the local network is reached over `http://` and `ws://`, which Android and iOS block
unless the app allows it. A host app for tests may allow it in its debug build only, on Android with
`android:usesCleartextTraffic="true"` in `src/debug/AndroidManifest.xml`. Never put it in the main or
release manifest: a release build reaches a server over `https://` and `wss://`.
