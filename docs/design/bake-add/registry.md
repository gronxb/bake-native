# bake add: the registry format and hosting

> **TL;DR** A registry is static files: `index.json` plus one immutable `<name>/<version>.json` per version, built by `bake registry build`. The docs site offers the module versions that `registry/published.json` names. Proof: E1 and E5.

Status: Done · Owner: gronxb · Date: 2026-12-23 · Type: reference

Part of [bake-add.md](../bake-add.md). Code: `packages/codegen/src/registry/`.

## Problem

Apps pin a module version and later merge newer ones into their edits.
That needs a published version that never changes, hashes to prove it, and a host anyone can run.

## Decision

Sources live in `registry/modules/<name>/`; `bake registry build` (`buildRegistry`) writes `registry/r/`, which is committed.

```text
registry/
  modules/clipboard/          sources, edited by hand
    module.json               { name, version, description, kind?, bake?, dependencies?, upgradeNotes? }
    Clipboard.native.ts       the spec
    Clipboard.ios.swift  Clipboard.mac.swift  Clipboard.kt  clipboard.rs  Clipboard.web.ts
  r/                          generated: every version ever published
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
| `bake` is `*`, `x.y.z`, `=x.y.z`, `>=x.y.z` or `^x.y.z`, space-joined; `bake add` refuses a range the running core misses. Official modules must name a range other than `*` | `satisfies`; `servedIndex` stops the docs build |
| `kind: "view"` marks a registry native view; its spec must extend `NativeView`. `upgradeNotes` maps a version to one text; `bake module upgrade` prints those an app passes, oldest first | `moduleItem`; `upgradeModules` |
| The CLI reads format 1 (an `oct` range) and format 2; the old `oct` CLI read format 1 only | `parseIndex`; `git show 20b0f177a:packages/octapus-js/src/registry.mjs` line 237 <!-- bake-legacy-name --> |

### Files and platforms

| File | Role | Platforms |
|---|---|---|
| `<Name>.native.ts` | spec, exactly one, UpperCamelCase | every target |
| `*.web.ts`, `*.web.js` (and `.tsx`, `.jsx`, `.mts`, `.mjs` forms) | implementation | web |
| `*.ios.swift`, `*.mac.swift` | implementation | ios, mac |
| `*.swift` | implementation | ios and mac |
| `*.kt` / `*.rs` | implementation | android / windows |
| `*Tests.swift`, `*Test.swift`, `*Test.kt`, `*_test.rs`, `*.test.ts`, any platform's file in `tests/` | test | its language's targets |
| `*.portable.ts`, `*.portable.tsx` in a view | implementation | every target |
| `*.tsx`, `*.jsx`, `*.tsrx` (and `*.ts` in a view) | client code | every target |
| `<Name>.native.json` | doc; declares native dependencies ([native-deps.md](native-deps.md)) | every target |
| anything else (`README.md`) | doc | every target |

A module supports the targets it has an implementation for; tests do not count.
A view's `.rs` files also count for mac when one defines `pub fn definition(`.

### Hosting

| Who | Reads |
|---|---|
| The CLI outside a checkout | `https://bake-native.com/r/bake` (`OFFICIAL_URL`) |
| The CLI inside a BakeNative checkout | `registry/r` from disk |
| Overrides, in order | a `registries` entry named `bakenative` (a mirror), then `BAKE_REGISTRY` (URL or directory) |
| Old `oct` clients | their built-in `https://octapusjs.dev/r`; the docs build serves the frozen format 1 index (`registry/legacy-index.json`) at `/r` <!-- bake-legacy-name --> |

The docs site deploys to Cloudflare (`docs/`, `pnpm deploy`); `predev` and `prebuild` run `copy-registry.ts`, which writes the usable part of `registry/r` to `public/r/bake`.

A merge to `main` deploys the site. A module version must not be offered before the BakeNative it needs is on npm. Its `bake` range alone does not prove that: `audio` 1.1.3 said `>=0.13.0`, but its Kotlin source used a later method.

`registry/published.json` names the newest BakeNative on npm (`bake`) and one version for each module (`modules`). The site serves that version as `latest` (`docs/scripts/served-registry.ts`).

| You | Do |
|---|---|
| Add a module | Add its line, after a compile as for a raised line. Without a line the docs build stops |
| Add a module that needs an unreleased BakeNative | Write `null` as its version: the site leaves it out, and the docs build prints that it waits. Not possible when the range of a version includes the published BakeNative |
| Publish a new version of a module | Nothing: it waits, and the docs build prints its name |
| Raise a line | Compile the module in an app on the published BakeNative first. Name the app and the platforms in the pull request |
| Release BakeNative | Check `npm view bake-native version`. Make one app on it with every module at its `latest` of the release tag, added from a checkout of the tag: `BAKE_REGISTRY=<checkout>/registry/r npx bake add <name>`. Call a method of each module and render each view: one that is only added or imported is not compiled. Build it for Android and iOS, and for desktop when a module has a desktop part. Modules that cannot stand in one app go into a second one. Then raise `bake` and the line of each module that compiles, in one edit. One that does not keeps its old line and gets a line in the open GitHub issue of its category. If its line is `null`, it needs a new version that compiles before `bake` can be raised |

Every version whose range includes the published BakeNative keeps its address, also one newer than its line. An app that has it can go back with `bake add <name>@<version> --overwrite`, which replaces its own edits. GitHub raw is not used: its `latest` would also name versions that wait, and a URL we serve survives a move of repository or host.

The build does not ask npm. It stops with a message when:

- `registry/published.json` or its `modules` is missing, or its `bake` is not a version like `1.0.0`;
- an offered version depends on a module that is left out, or `null` would leave out a usable version;
- a module has no line, or a line names no module, no existing version, or one that needs a newer BakeNative;
- an official module version has no `bake` range, or `*`.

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
| E1 | The official registry is current | `node packages/cli/dist/bake.js registry build --check` | `✓ registry  25 modules (up to date)`, exit 0 | ✅ 2026-12-23 |
| E2 | Build, immutability, location order and private headers | `pnpm exec vitest run packages/cli/test/bake-add.test.ts packages/codegen/test/registry.test.ts -t registry` | `14 passed` | ✅ 2026-12-25 |
| E3 | The official URL | `OFFICIAL_URL` in `packages/codegen/src/registry/types.ts`; `curl -sI https://bake-native.com/r/bake/index.json` | `https://bake-native.com/r/bake`; status 200 | ✅ 2026-12-23 |
| E4 | The docs build serves both generations | `node docs/scripts/copy-registry.ts` (`servedIndex`, `legacyIndexFile`) | in `docs/public/r`: `bake/index.json` is format 2, `index.json` equals `registry/legacy-index.json` | ✅ 2026-12-25 |
| E5 | The site offers the listed version, and a wrong or missing line stops the build | `pnpm exec vitest run tools/served-registry.test.ts` | `8 passed` | ✅ 2026-12-25 |
