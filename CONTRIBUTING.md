# Contributing to BakeNative

Open an issue before starting a large change so we can agree on the direction first.

## Set up

BakeNative is built from source. You need Node 22.22.2 or newer and pnpm 10 (the version is pinned in
`package.json`; `corepack enable` picks it up). Native work also needs:

- macOS and iOS: Xcode (plus Command Line Tools for Metal shaders) and cmake (`brew install cmake`).
- Desktop GPUI host (macOS Metal & Windows x64 DirectX 11): Rust with Cargo (`cargo run --manifest-path native/rust/Cargo.toml -p bake-host-gpui --bin bake_desktop`). On Windows x64, install Visual Studio Build Tools (MSVC + Windows SDK), cmake, ninja, and Python 3.
- Android: the NDK (see `examples/android-brownfield/README.md`).
- The Rust core (`bake-core`, `bake-jsi`, `bake-host-gpui`): a Rust toolchain with Cargo.

```sh
git clone https://github.com/gronxb/bake-native.git bakenative
cd bakenative
pnpm install
pnpm hermes        # builds Hermes and hermesc into native/hermes/artifacts (slow the first time)
```

See the [README](README.md#build-targets) for target host details and
[Installation](https://bake-native.com/docs/installation) for how to use your checkout from an
app.

## Before you open a pull request

Run the regression gate when you change `native/`, `packages/` or `tools/`:

```sh
pnpm check         # runs the checks your change needs (Rust core/host tests, JS tests, app builds, legacy-name and API checks)
pnpm check:quick   # runs the fast checks
```

Steps that need a tool you do not have (Cargo, Xcode, a platform SDK) are skipped and say so.
Add or update tests next to the code you change.

If you change the `bake` CLI, run `pnpm --filter bake-native build`. Check the available commands with
`node packages/cli/dist/bake.js --help`.

## Commits and pull requests

Create a branch from the latest `main` in your fork or this repository. Push your branch and open
a pull request against `main`. Direct pushes to `main` are blocked, including for maintainers.

- Describe the change and list the checks you ran in the PR template.
- A pull request, draft or ready, runs only the fast checks. Its `CI gate` stays red with "fast checks only,
  the train runs the rest": a maintainer's merge train runs every Linux job for several pull requests at once
  and merges them. The gate also stays red after a full run by hand. The macOS jobs run on `main` after the merge.
- If you change Swift, Objective-C or `native/uikit`, write in the PR which command passed on a Mac, at which
  commit.
- When you open a non-draft PR or mark a draft ready for review, a workflow posts
  `@codex review`. To request another review after a fix, post the same comment.
- Pull requests publish no package previews for now: a preview does not carry its third-party notices yet.
- Commit messages and pull request titles follow
  [Conventional Commits](https://www.conventionalcommits.org): `<type>(<scope>)?: <summary>`.
  `type` is one of `feat`, `fix`, `perf`, `refactor`, `test`, `docs`, `build`, `ci`, `chore`,
  `revert`. The optional scope names the area (`core`, `css`, `layout`, `text`, `svg`, `ios`,
  `macos`, `android`, `windows`, `web`, `cli`, `js`, …). Add `!` for a breaking change, e.g.
  `feat(core)!: rename the bundle format`.
- Pull requests are squash-merged. The squashed commit takes the PR title and body, so the PR title
  must itself be a valid conventional commit. A check on every pull request enforces this.
- Write what the change does. Do not reference private tracker ids or internal ticket numbers
  anywhere: source, comments, docs, test names, error messages, commits, PR titles or bodies, or
  branch names.

## Before a release

Some Android tests need the real window manager and a real keyboard. No CI job runs them, so a person does,
on the commit that is released:

- [ ] Build the test APK once: `sh native/android/gradlew --project-dir native/android -I "$PWD/tools/android-device-tests/min-sdk-28.init.gradle" :bakenative:assembleDebugAndroidTest`
- [ ] Android 9, `arm64-v8a`: `node tools/android-device-tests/run.ts --serial <adb serial>`
- [ ] Android 9, `armeabi-v7a`, on a device that allows it: the same command with `--abi armeabi-v7a`
- [ ] One device with API 34 or newer: the same command

The `armeabi-v7a` run proves only the Kotlin side in a 32-bit process: the test APK holds no native library of ours.

Each run has to end with exit status 0. Keep its output: it names the commit, the API level and the architecture.
`node tools/ci-tests-cli.ts check` prints how many tests these are.

## Dependency rules

`tools/check-deps.ts` enforces these on every publishable package (it runs in `pnpm check`):

- Test tools (Playwright, Vitest, e2e drivers, …) are never a dependency or peer of `@bake-native/core`.
  Shared test helpers live in `packages/testing`, which is private and never published.
  `devDependencies` for a package's own tests are fine.
- The app chooses its bundler. `vite` (or any other bundler) is not a dependency or peer; code that
  needs one loads the app's copy lazily or lives in an optional subpath.
- React is a required peer of `@bake-native/react`. The shared core is independent of either renderer.
- `octane` is a required peer of `@bake-native/octane`. Keep its range on the pnpm catalog version
  (`"octane": "catalog:"`), the one `compat.json` names.

## Docs site

The site in `docs/` is built with [Fumadocs](https://fumadocs.dev) on [Waku](https://waku.gg). `pnpm --dir docs deploy`
builds it and deploys the generated Worker (`bake-native-docs`, `docs/wrangler.jsonc`) and static assets to
https://bake-native.com. The older `octapus-docs` Worker still serves https://octapusjs.dev/r for installed clients.

## Native modules

Adding a native function that JavaScript can call has its own guide:
[Native modules](https://bake-native.com/docs/guides/native-modules).

## Reporting bugs and security issues

Use the issue templates for bugs and feature requests. Report security vulnerabilities privately as
described in [SECURITY.md](SECURITY.md), not in a public issue.

## Code of conduct

This project follows the [Code of Conduct](CODE_OF_CONDUCT.md). By taking part you agree to it.

## License

By contributing you agree that your contributions are licensed under the [Apache License 2.0](LICENSE).
