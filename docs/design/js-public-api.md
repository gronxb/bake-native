# JavaScript and CLI public API

> **TL;DR** `packages/core/public-api.txt` is the reviewed inventory of public package exports and visible `bake` CLI options. After building, run `node tools/check-js-api.ts` to detect changes in exported names or CLI flags.

Status: Accepted · Owner: gronxb · Date: 2026-12-13 · Type: reference

## Problem

Nine packages expose entry points. The `bake-native` package also ships the `bake` binary.
An export or CLI option can appear or vanish in a refactor without anyone reviewing it.

## Decision

We keep one inventory and one check.

| Step | Command | Effect |
|---|---|---|
| Build | `pnpm --filter bake-native --filter @bake-native/react --filter @bake-native/octane --filter create-bake-app build` | the dist files the check reads (as `release.yml` runs it) |
| Check | `node tools/check-js-api.ts` | exit 1 and a `-`/`+` diff on drift |
| Accept | `node tools/check-js-api.ts --write` | rewrites the inventory, only after reviewing the diff |

The inventory covers `bake-native`, `@bake-native/core`, `@bake-native/react`, `@bake-native/octane`, `@bake-native/screens`, `@bake-native/router-core`, `@bake-native/react-router`, `@bake-native/octane-router` and `create-bake-app`.
It lists package entry points, runtime and type exports, binaries and the visible options in `bake` command help.
`pnpm check` runs it in the `deps` stage; the release workflow runs it after the build.

| Consumer | Entry points |
|---|---|
| App configuration | `defineConfig` and config types from `bake-native`, fonts go in `bake.config.ts` `fonts` |
| App code | native modules, locale, transform, the `ViewRef` type and other shared helpers from the `@bake-native/react` or `@bake-native/octane` root |
| UI | universal UI from `./ui`, SwiftUI from `./ui/swift-ui`, under the chosen adapter |
| Shared specs | types from `@bake-native/core`; shared module declarations augment it (`declare module '@bake-native/core'`) |
| App debugging | `bake inspect` drives the host; the renderer's `./devtools` registers app state (`exposeState`) and observes locale changes (`onLocaleChange`) |
| Testing | `runScenarios` from `@bake-native/core/host` runs a module's shared scenarios against its web implementation |

The check also rejects these changes to the package boundaries.

- The React and Octane roots export different names (`types` or `default`).
- The CLI drops `defineConfig` or `BakeConfig`, or a renderer or core starts exporting either one.
- A renderer drops `NativeModuleRegistry`, `webSpec`, `measureText`, `locale`, `transform`, `viewCommand` or shared components such as `View`, `Text`, `List`.
- An adapter lacks `./ui` or `./ui/swift-ui`, or exports `./rn`, `./native`, `./list`, `./views` or a similar helper subpath instead of the root.
- An adapter exports any `./fonts/...` subpath, or any package exports a wildcard subpath.

Both renderers use `<List data={rows} itemHeight={48} renderItem={({ item, index }) => renderRow(item, index)} />`.
The inventory compares exported names only. Type checks and renderer tests verify props and callbacks.

The CLI reads the host protocol from `compat.json`, batch encoding from `src/batch-contract.json` and supported features from `src/native-support.json`.
These files ship inside `@bake-native/core` without public exports. The CLI reads its own version from its exported `./package.json`.

The build imports `controls.css` and `ui/switch-slider.css` by path. Both renderers import `@bake-native/core/host-runtime`.

Checkout tests import internal helpers directly. The private `@bake-native/testing` package imports the inspect client from `packages/cli/cli/client.ts`.
The CLI excludes `dist/internal.js` from its package.

| Command | Output |
| --- | --- |
| `bake package spm` | SwiftPM binary package |
| `bake package ios` | XCFramework or a standalone iOS app with `--standalone` |
| `bake package android` | AAR or a standalone Android app with `--standalone` |
| `bake package desktop` | macOS or Windows app |

The inventory excludes hidden options such as `bake build --no-aot-check`, `bake check --aot --direct` and `bake dev --debounce`.
It also excludes `--pipe` and `--query` under `bake inspect`.

## Expected result

| # | Check | How | Expect | Seen |
|---|---|---|---|---|
| E1 | The inventory matches the built packages and CLI help | after the Build step, `node tools/check-js-api.ts` | exit 0, no output | ✅ 2026-12-13 |
| E2 | Drift fails the check, and the file stays untouched | the drift probe below hides the `bake help` line from the check's read | exit 1, prints `+ bake help` and `BakeNative API changed. ...` | ✅ 2026-12-13 |
| E3 | `pnpm check` runs the check | `tools/check.ts:491` | `step('@bake-native/core public API (tools/check-js-api.ts)', ...)` | ✅ 2026-12-13 |
| E4 | Adapter roots must stay equal | `tools/check-js-api.ts:152-174` | throws `... root (<condition>) exports diverged` | ✅ 2026-12-13 |
| E5 | Hidden options are not in the inventory | `grep -c -- "--debounce\|--no-aot-check\|--pipe\|--query\|--direct" packages/core/public-api.txt` | `0` | ✅ 2026-12-13 |
| E6 | `ViewRef` is a root type | `packages/core/src/index.d.ts:32` | `export type { ViewRef } from './view-ref.js';` | ✅ 2026-12-13 |
| E7 | The host runtime has an export | `packages/core/package.json:21` | `"./host-runtime": "./src/host-runtime.js"` | ✅ 2026-12-13 |

The read-only drift probe patches `fs.readFileSync` in memory.

```sh
node -e "const fs=require('fs'),m=require('module'),r=fs.readFileSync;fs.readFileSync=(p,...a)=>String(p).endsWith('public-api.txt')?r(p,...a).replace(/^bake help\r?\n/m,''):r(p,...a);m.syncBuiltinESMExports();import('./tools/check-js-api.ts')"
```

## Not doing

- `bake snap` is absent from `packages/cli/cli/main.ts`.
- Keep the full list of exports in `packages/core/public-api.txt`.
