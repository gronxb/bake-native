# bake add: native modules from a registry

> **TL;DR** Native modules are source the app owns, copied from a static registry into `native/<name>/`, locked by hash. `bake diff` shows edits, `bake upgrade` merges 3-way. Proof: `bake-add.test.ts` passes 34 tests. The host runtime for the generated registration is gone since `297b3a75d`.

Status: Accepted · Owner: gronxb · Date: 2026-12-12 · Type: decision

Paths: `src/`, `cli/` and `templates/` are in `packages/core/`.

## Problem

An app needs native code for each target, and it must edit that code like its own.
A package hides the source; a plain copy loses track of where it came from.
So the app cannot tell which version it took, and cannot merge a newer one into its edits.

## Decision

We will ship native modules as source in the style of shadcn, not as packages.

| Piece | What it does | Page |
|---|---|---|
| Registry | static JSON: `index.json` and one immutable item per version, no server logic | [registry.md](bake-add/registry.md) |
| `bake add` | copies the spec `<Name>.native.ts` and the implementations of the `bake.config.ts` targets to `native/<name>/`, writes `bake-modules.json` | [app-commands.md](bake-add/app-commands.md) |
| `bake diff` / `bake status` | the app's edits and the registry's newer versions; a `+dirty` version label | [app-commands.md](bake-add/app-commands.md) |
| `bake upgrade` | three-way merge against the locked version; never overwrites an edit silently | [upgrade.md](bake-add/upgrade.md) |
| Glue | registration, type conversion, thread hops and events are generated on every build, never copied | [build-glue.md](bake-add/build-glue.md) |
| `<Name>.native.json` | the module's Swift packages, Maven artifacts and crates | [native-deps.md](bake-add/native-deps.md) |
| OTA fingerprint | the hash of the native interface a bundle needs | [ota-fingerprint.md](bake-add/ota-fingerprint.md) |

```sh
bake add clipboard            # native/clipboard/{Clipboard.native.ts, Clipboard.kt, clipboard.rs, ...}
bake diff                     # local edits and registry changes, as unified diffs
bake upgrade clipboard        # three-way merge; conflict markers + exit 1 on a real conflict
bake remove clipboard
bake add acme/camera@1.2.0    # a third-party registry from bake.config.ts `registries`
```

After `bake add` the files are the app's.

The official registry has 23 modules, from `activity-result` to `web-view`.
`bake create` adds `clipboard`, `linking`, `share` and `haptics`, from the official registry or `--registry`.

The spec format and the generator come from [native-module-specs.md](native-module-specs.md).
The host runtime the generated registration targets was removed with the v1 engine in `297b3a75d`; see [build-glue.md](bake-add/build-glue.md).

Recorded on 2026-12-03 (`ee99ac934`), before that removal: a `bake create` app called the Clipboard module from `bake add` on Windows and Android.

No such Apple run is recorded. Apple has only the registry modules' Swift tests, [build-glue.md](bake-add/build-glue.md) E5, not run here.
User guide: `docs/content/docs/modules/registry.mdx`.

## Alternatives

What shadcn does (its registry docs and `shadcn-ui/ui` `packages/shadcn`; no code taken):

| shadcn | Why it is not enough for native code |
|---|---|
| `shadcn build` turns `registry.json` into one `<name>.json` per item, file text in `files[].content`; static JSON over HTTP, dynamic route handlers optional | kept: our registry is the same static model |
| `components.json` `registries` maps `@acme` to a URL template `…/{name}.json`; `headers` / `params` expand `${VAR}`; `registryDependencies` take a bare name, `@ns/name`, a URL or a path | kept: aliases, headers and dependencies |
| no version field (`meta.version` is a convention the CLI does not read), no lockfile, no integrity hash | the build compiles and links this code: the app must know the exact source it took |
| `add --diff` (formerly `shadcn diff`) compares latest with local, two ways; pinning only by GitHub ref or `?version=` | no record of the base, so no three-way merge |

We add three things: immutable versioned items, a lock with hashes, and three-way merges against the locked version.

## Expected result

| # | Check | How | Expect | Seen |
|---|---|---|---|---|
| E1 | add, diff, upgrade, remove, the lock and the fail-closed build behave as these pages say | `pnpm exec vitest run packages/core/bake-add.test.ts` | `34 passed` | ✅ 2026-12-12 |
| E2 | The committed registry matches its sources | `node packages/core/bake.ts registry build --check` | `✓ registry  23 modules (up to date)`, exit 0 | ✅ 2026-12-12 |
| E3 | `bake create` adds the four starter modules | `packages/create-bake-app/src/create.ts:24` | `['clipboard', 'linking', 'share', 'haptics']` | ✅ 2026-12-12 |
| E4 | The guide moved | `docs/public/_redirects:5` | `/docs/guides/bake-add /docs/modules/registry 301` | ✅ 2026-12-12 |

## Not doing

- No host checks `requires.nativeModules` at boot. The rule is left only as the JS helper `missingNativeModules` (`packages/core/compat.ts:205`, called by tests) and `tests/compat/native-modules.json`.
- No build unit for `clipboard`, `linking` and `share`: every host has them, and the app's own copy wins.
- `@bake-native/core` exports no module subpaths. Importing `@bake-native/octane/clipboard`, `/linking` or `/share` is a build error that points to `bake add` (`src/build-bundle.ts` `MOVED_MODULES`).
