# bake add: the registry format and hosting

> **TL;DR** A registry is static files: `index.json` plus one immutable `<name>/<version>.json` per version, built by `bake registry build`. Proof: `--check` reports the official registry up to date.

Status: Done · Owner: gronxb · Date: 2026-12-12 · Type: reference

Part of [bake-add.md](../bake-add.md). Code: `packages/core/src/registry.ts`.

## Problem

Apps pin a module version and later merge newer ones into their edits.
That needs a published version that never changes, hashes to prove it, and a host anyone can run.

## Decision

Sources live in `registry/modules/<name>/`; `bake registry build` (`buildRegistry`) writes the served `registry/r/`, which is committed.

```text
registry/
  modules/clipboard/          sources, edited by hand
    module.json               { name, version, description, kind?, bake?, dependencies? }
    Clipboard.native.ts       the spec
    Clipboard.ios.swift  Clipboard.mac.swift  Clipboard.kt  clipboard.rs  Clipboard.web.ts
  r/                          generated, served as is
    index.json                every module, every version
    clipboard/2.0.3.json      one item per version: metadata and every file's text
```

`index.json` is format 2: `format`, `name` (`bakenative`), and per module `latest`, `description` and `versions`.
Each version lists `module` (the spec's name), `bake` (a `@bake-native/core` range), `dependencies` (modules of the same registry), `platforms`, `files` and `sha256`.
Each file has `path`, `role`, `platforms` and `sha256`; the version's `sha256` is of its item file.

| Rule | Where it holds |
|---|---|
| A published version never changes: changed sources with the same `version` stop the build, which asks for a new one | `buildRegistry`; old items stay and the index lists them all |
| `bake registry build --check` fails when `r/` is out of date | also run by the docs build (`docs/scripts/copy-registry.ts`) |
| Text is stored and hashed with LF line ends, so a CRLF checkout hashes the same | `normalize` |
| Platforms come from file names; a `platforms` key in `module.json` is refused as unknown | `readModuleMeta` |
| `bake` is `*`, `x.y.z`, `=x.y.z`, `>=x.y.z` or `^x.y.z`, space-joined; `bake add` refuses a range the running core misses | `satisfies` |
| `kind: "view"` marks a registry native view; its spec must extend `NativeView` | `moduleItem` |
| The CLI reads format 1 (an `oct` range) and format 2; the old `oct` CLI read format 1 only | `parseIndex`; `git show 20b0f177a:packages/octapus-js/src/registry.mjs` line 237 <!-- bake-legacy-name --> |

### Files and platforms

| File | Role | Platforms |
|---|---|---|
| `<Name>.native.ts` | spec, exactly one, UpperCamelCase | every target |
| `*.web.ts`, `*.web.js` (and `.tsx`, `.jsx`, `.mts`, `.mjs` forms) | implementation | web |
| `*.ios.swift`, `*.mac.swift` | implementation | ios, mac |
| `*.swift` | implementation | ios and mac |
| `*.kt` / `*.rs` | implementation | android / windows |
| `*Tests.swift`, `*Test.swift`, `*Test.kt`, `*_test.rs`, `*.test.ts`, anything in `tests/` | test | its language's targets |
| `*.tsx`, `*.jsx`, `*.tsrx` (and `*.ts` in a view) | client code | every target |
| `<Name>.native.json` | native dependencies ([native-deps.md](native-deps.md)) | the families it names |
| anything else (`README.md`) | doc | every target |

A module supports the targets it has an implementation for; tests do not count.

### Hosting

| Who | Reads |
|---|---|
| The CLI outside a checkout | `https://bake-native.com/r/bake` (`OFFICIAL_URL`) |
| The CLI inside a BakeNative checkout | `registry/r` from disk |
| Overrides, in order | a `registries` entry named `bakenative` (a mirror), then `BAKE_REGISTRY` (URL or directory) |
| Old `oct` clients | their built-in `https://octapusjs.dev/r`; the docs build serves the frozen format 1 index (`registry/legacy-index.json`) at `/r` <!-- bake-legacy-name --> |

The docs site deploys to Cloudflare (`docs/`, `pnpm deploy`); `predev` and `prebuild` run `copy-registry.ts`, which copies `registry/r` to `public/r/bake`.

A merge to `main` deploys the site. A module version whose `bake` range does not include the version in `registry/published.json` waits: the site serves the newest version that fits (`docs/scripts/served-registry.ts`). After a release to npm, raise that one value.

GitHub raw is not used: the repository is private, so raw URLs need a token. A URL we serve also survives a move of repository or host.

Versions are pinned by path (`r/bake/<name>/<version>.json`), not by git tag. Modules have their own versions, independent of the repository; the lock's `sha256` proves the content.

### Third-party and private registries

```ts
export default defineConfig({
  targets: ['ios', 'android'],
  registries: {
    acme: 'https://registry.acme.dev/r',
    corp: { url: 'https://npm.corp.example/bakenative', headers: { Authorization: 'Bearer ${CORP_REGISTRY_TOKEN}' } },
  },
});
```

`bake add acme/camera` reads `https://registry.acme.dev/r/index.json`. Anyone can publish one with `bake registry build` and a static host.

Header values expand `${NAME}` from the environment at request time; a missing variable is an error that names it.
The lock records the alias, never a URL secret or a header value.

## Expected result

| # | Check | How | Expect | Seen |
|---|---|---|---|---|
| E1 | The official registry is current | `node packages/core/bake.ts registry build --check` | `✓ registry  23 modules (up to date)`, exit 0 | ✅ 2026-12-12 |
| E2 | Build, immutability, location order and private headers | `pnpm exec vitest run packages/core/bake-add.test.ts -t registry` | `11 passed`, 23 skipped | ✅ 2026-12-12 |
| E3 | The official URL | `packages/core/src/registry.ts:41` | `OFFICIAL_URL = 'https://bake-native.com/r/bake'` | ✅ 2026-12-12 |
| E4 | The docs build serves both generations | `docs/scripts/copy-registry.ts:21-22` | `r` copied to `bake`, `legacy-index.json` to `index.json` | ✅ 2026-12-12 |
