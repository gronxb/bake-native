# BakeNative native module registry

The official registry `bake add` copies modules from. Each module is a folder in `modules/<name>/`:

- `module.json`: `name`, `version`, `description`, `bake` (the @bake-native/core versions it works with, such
  as `>=0.0.1`; not `*`, or the docs build stops) and optionally `dependencies` (other module names) and
  `upgradeNotes` (version → what `bake module upgrade` says to an app that comes from an older version).
- `<Name>.native.ts`: the spec, the one source of truth.
- The implementations, one per platform, named by platform: `*.ios.swift`, `*.mac.swift` (or one
  `*.swift` for both), `*.kt` (Android), `*.rs` (Windows), `*.web.ts`. The platforms a module
  supports are the implementations it has.

`r/` holds every version ever published: `r/index.json` and `r/<name>/<version>.json`, generated: run
`node packages/cli/dist/bake.js registry build`
after changing a module, with a new `version` in its `module.json` (a published version never changes;
the build refuses to rewrite one). Design: `docs/design/bake-add.md`.

The docs build serves at https://bake-native.com/r/bake the versions that work with the BakeNative on npm.
`published.json` names that BakeNative and the version of each module that `bake add` takes. A new module needs a
line there: a version, or `null` while it waits for a BakeNative release. A new version waits until its line is raised,
and that takes a compile in an app on the published BakeNative, also after a release. Steps: `docs/design/bake-add/registry.md`.

The docs build serves the frozen original registry at `/r` for installed clients.
Its index is `legacy-index.json`. The immutable version files it names also
remain in `r/` so `bake module upgrade` can merge app-owned edits against the original source.
