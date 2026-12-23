# Changesets

Every change that users of `@bake-native/core` should see gets a changeset: `pnpm changeset`, pick
`@bake-native/core`, the bump (patch or minor), and one line that says what changed for the user.
BakeNative stays on 0.x: a breaking change is `minor` and starts with `**Breaking change.**`. Never write
`major` unless the owner explicitly asks for it: it would release 1.0.0, so `tools/check-changeset.ts` refuses it.
The `@bake-native/toolchain-*` packages are released with `@bake-native/core` at the same version (`fixed` in
`config.json`); private packages (`@bake-native/testing`, examples, tests) are never released.

Write the summary for the public changelog: no issue-tracker ids.

The release workflow (`.github/workflows/release.yml`, `docs/content/docs/guides/releasing.mdx`)
turns merged changesets into a "Version Packages" pull request, and after that PR is merged it
builds every host's toolchain and stages the npm publish (OIDC, `npm stage publish`).
