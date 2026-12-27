---
"@bake-native/bundler-vite": minor
"@bake-native/compiler": minor
"bake-native": minor
---

**Breaking change.** Native targets no longer take the file that an npm package has for browsers. iOS, Android, macOS and Windows have no page, so a file that calls `document` failed there.

- **Which file a native target takes:** the package's file for `bake-native`, then its file for `react-native` if that runs without React Native, then the default file. It is one choice for the whole package. The web takes the same files as before.
- **What you see:** when a package has a file for browsers and your app gets the default one, the build prints one line with both names.
- **What to do:** a default file that needs Node.js now fails the build, for example `node-fetch` 2 or `ws` 8. Call the global `fetch()` or `WebSocket` in your own code. If a library imports the package, point its name at a file of your app that passes on the global one, with an alias in `bake.config.ts`:

```ts
vite: { resolve: { alias: { 'node-fetch': fileURLToPath(new URL('./src/node-fetch.cjs', import.meta.url)) } } },
```

The guide "Vite" shows that file.

A package that passes on a name from a Node.js module (`export { randomFillSync as default } from 'node:crypto'`) now gets the same message as one that imports it. Before, the build stopped with a missing export.
