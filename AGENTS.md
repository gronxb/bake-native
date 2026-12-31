# Agent notes

BakeNative runs React and Octane apps on web, iOS, Android, macOS and Windows. Before you finish,
run `pnpm check` (it picks the checks your change needs; `--quick` runs the fast ones) and fix what it reports.

Call the first-screen snapshot a binary `.baked` file and its magic number `BAKED_MAGIC`. Never use the
magic's four ASCII letters as a name in code, comments, tests, output or docs (`tools/check-legacy-names.ts`).

## Decisions

For a design decision, a new request or a choice between approaches, use the three skills in `.agents/skills/`:
[`design-principles`](.agents/skills/design-principles/SKILL.md) (how to decide),
[`project-goals`](.agents/skills/project-goals/SKILL.md) (how success is measured) and
[`empirical-research`](.agents/skills/empirical-research/SKILL.md) (decide with evidence).

## Code structure (modular, unit-testable by default)

- **Hard 800-line cap; split proactively at 500–600 lines.** Every production source file under `packages/`, `native/`, `tools/`, and `tests/e2e/support/` is capped at **800 lines** (`MAX_PROD_FILE_LINES = 800`, enforced mechanically by `file-size-ratchet` in `tools/check-repo-rules.ts` across `pnpm check` and `pnpm check:quick`). Do not wait until a file reaches 800 lines: split proactively around **500–600 lines** or as soon as a second distinct responsibility emerges.
- **Shrink-only ratchet (`tools/file-size-ratchet.json`).** Pre-existing files above 800 lines are grandfathered at their recorded line caps. **Never add a new file to `tools/file-size-ratchet.json` and never raise an existing cap** (the gate rejects cap increases and new entries against `origin/main`). Growing a ratcheted file by even 1 line fails the gate — extract modules instead. Whenever refactoring shrinks a ratcheted file, lower its cap in `tools/file-size-ratchet.json` in the same change; once it drops to `<= 800` lines or is deleted, remove its entry (stale entries fail the gate). Never evade the cap by placing production code in test/fixture/vendor paths or adding hand-written files to `GENERATED_SOURCE_FILES` (strictly reserved for machine-generated outputs with a checked-in generator).
- **Never slice mechanically to beat the line limit.** Do not split a large class or file into arbitrary chunks or `extension` files that remain tightly coupled to OS views, global singletons, or I/O. Every extracted file must have a clear responsibility boundary and lower coupling, not just fewer lines.
- **Separate pure logic from thin adapters.** Extract pure logic — state transitions, parsing, layout/geometry/coordinate math, clamping, formatting, spec/role mapping, serialization — into standalone modules (pure functions and value types) with zero dependency on UIKit, Android View, GPUI, JSI, filesystem, or network APIs.
- **Inject external dependencies explicitly.** Pass clocks/time, filesystem/network I/O, host bridges, and OS APIs via explicit parameters, protocols, or interfaces instead of global lookups so isolated unit tests run in milliseconds without full runtimes, emulators, or devices.
- **Keep entrypoints thin and always pair splits with unit tests.** Host, view, and CLI entrypoint files should contain only thin composition, wiring, and platform bindings. Whenever you split a file or extract a logic module, add focused unit tests verifying the extracted pure module in isolation in the same change.

## Pull requests and the merge queue

`main` is merged by a queue (`mk`, on the Mac mini). It watches labels. **Do not merge, and do not mark a pull request ready to start CI.** Keep it a draft; the queue tests it together with others.

**CI runs the heavy jobs once per train, not per pull request.** A single pull request, draft or ready, runs only the fast checks: rules, fail-closed, the support list, and scaffold when it changes a file that scaffold uses. Its `CI gate` is always red with "fast checks only, the train runs the rest", so read the other checks. The label `ci: full` starts one full Linux run of the branch, and `gh workflow run parity.yml --ref <branch>` does the same. The gate stays red after it too, with "every Linux job passed, only a train merges". Only a train, the version pull request and `main` can have a green one.

**The macOS jobs run on `main` after the merge** (`macos.yml`), and only for files that changed since they last passed. The commit statuses `macos/<job id>` count as such a pass: only `mk` writes them, never set one yourself. So a pull request that changes Swift, Objective-C or anything under `native/uikit` names in its text the green run on a Mac at its commit: the command, the commit and the result.

| Label | Set it when |
|---|---|
| `queue: approved` | The review of the **current commit** is finished and nothing is left but CI. Only the reviewer sets it, never the author for their own work |
| `queue: alone` | It must merge by itself: large, or risky to undo |
| `queue: waiting` | It waits on purpose. Add the comment below, or it is listed as an error |

The label `queue: repair` is for the repair of a red `main`, and only the audit thread sets it.

- **A new commit ends the approval.** The queue removes the label and says so. Ask for a new review. Merging `main` in without a conflict keeps it.
- **Take it back** by removing the label. This works until the train merges. The time of the label is the place in the queue, so setting it again gives a new, later place.
- **After the merge** a pull request shows as closed, not as merged: the train is what GitHub merges. A comment links the train and the commit.
- **Order:** first the pull requests that others wait for, then the oldest approval. An older pull request that is approved later passes nobody.
- **What rides together:** up to 8 pull requests per train, one CI run for all. Device code limits it: at most 3 with Android code and 3 with Apple code, and no two that change the same file. One with shared device code (Rust, JSI, Hermes, C and C++, or both sides at once) is the only one with device code in its train. So keep a pull request to one side when you can. TypeScript in `packages/` is no device code.
- **Stacks:** approve each pull request of a stack by itself. One rides only with, or after, the one it stands on; then the queue moves its base to `main`. The queue never takes a GitHub stack apart. If it says that one blocks a merge, its owner takes it apart.
- **Waiting:** one comment with these lines. The queue removes the label when the date or the pull request arrives.

      queue: waiting
      until: 2026-12-26
      why: needs the font change first

  Use `for: #617` instead of `until:` to wait for a pull request.
- **Owner:** all agents share one account, so write `Owner: <machine, thread>` in a comment when you take over a pull request.
- **12 hours without a commit, review or comment** and it is listed as stale. Finish it, hand it over, or let it wait with a reason.
- **Benches on the Mac mini:** the queue merges nothing while `~/.merge-keeper/quiet` exists there. The text of that file names the bench and its expected end. A measurement longer than 20 minutes removes the file between two parts until `~/.merge-keeper/looked` is newer than the removal, but 10 minutes at most, then sets it again. The queue writes `looked` after a look after which it had nothing left to do. Remove it at the end, also after an error.
- **Push your work.** Commits that exist on one machine only are reported.
- `mk status` shows every pull request with its state and next step, `mk plan` the next trains. Both take `--json`.

## Docs (clear structure, visual public docs, adversarial review)

- Write every doc you are asked for with the [`doc-page`](.agents/skills/doc-page/SKILL.md) skill:
  - Internal engineering docs (`docs/design/*.md`): one page, fixed sections, an `Expected result` proof table.
  - Public website docs (`docs/content/docs/**/*.mdx`): **visual-first** for concepts (color-coded diagram/chart components) and **code-first** for guides (copy-pasteable code over prose), plain-English headings, and no raw internal CLI proof tables.
  - Every public page states where its feature runs (`<Availability />`). A page that puts something on screen shows its own example working: a recorded `<TeaserVideo>`, or a `<…Motion />` graphic when it cannot be recorded.
  - Every doc passes `node tools/doc-page.ts <doc>` and a fresh reviewer subagent returning PASS.
- Claude Code, Codex and Gemini CLI load the skill by name (`/doc-page`, `$doc-page`, or a request to write a doc).
  `.agents/skills/doc-page` is the source; `.claude/skills/doc-page` is a copy that `tools/doc-page.test.ts` keeps equal.

## E2E tests (five commands, one scenario set)

- E2E is checked only with five commands at the repository root: `pnpm e2e:ios`, `pnpm e2e:android`, `pnpm e2e:web`, `pnpm e2e:macos`, `pnpm e2e:windows`. Each runs [the only E2E config](tests/e2e/e2e.config.ts) on one target; extra arguments pass through (`pnpm e2e:web scenarios/router --reporter list`, `--grep`, `--tag`, `--last-failed`, `--output <dir>`). Operator guide: [tests/e2e/README.md](tests/e2e/README.md).
- **Never create another `tests/e2e/e2e*.config.*` file or `e2e:*` script** (enforced by `single-end-to-end-config` and `end-to-end-script-names` in `tools/check-repo-rules.ts`).
- **Develop for the intersection, fail-closed.** A test under `tests/e2e/scenarios/<feature>/` declares no platform and must pass on all five. When it fails on one platform, that platform is not respected yet: fix the product (host, engine, runtime). Only when the difference is the platform's nature, put the test under `tests/e2e/platform/<feature>/` with `...only(['ios', 'android'], 'why')` from [support/platform.ts](tests/e2e/support/platform.ts). No raw `platforms:`, `test.skip`, `.only`, weakened assertions or retries. Branch with `isMobile`/`isDesktop`/`isWeb` only where the input or the platform's role name differs, never to assert less.
- For a user-visible feature, extend the Brownfield app or add a focused example to [the catalog](examples/brownfield-catalog.json), with a reproducible initial state and a visible outcome. Register its `renderer/id` in [SCENARIOS](tests/e2e/scenarios.ts) and use the same id for `scenarioTags(id)` and `openScenario(fixtures, id)`. Declare `unavailable` on a scenario only where the screen cannot exist on a platform.
- [The gate](tests/e2e/scenarios.test.ts) (in `pnpm check`; alone: `pnpm exec vitest run tests/e2e/scenarios.test.ts`) needs no device: it checks the layout rules and that every catalog screen has a runnable test on each of the five targets.
- `node tests/e2e/prepare.ts <platform> [--only <example>]` builds what a platform runs against (bundles, desktop host, Brownfield app). Where a mobile device comes from is the control layer's job (`tests/e2e/control/`, `E2E_CONTROL`): attached `agent-device` sessions or local devices by default, hosted Expo devices with `E2E_CONTROL=expo`. A spec never reads device env.
- Tag checks of accessible names, roles, states or focus with `[...scenarioTags(id), 'a11y']`. Model QA lives in `tests/e2e/agent-qa/` (only with `E2E_AGENT_QA=1`).
- `tests/e2e/pipeline.<name>.config.ts` files are measurement pipelines (parity5, flicker, bench, first frame, locales, …), not E2E. Each is listed in `PIPELINE_CONFIGS` (`pipeline-config-list`); a check of what a screen does belongs in the E2E suite. Chromium reference comparisons run in [parity5](tests/e2e/parity5/README.md).
- Locally, run each command on a matching machine: `web`, `windows` and `android` (through the home Simlock farm) on the Windows PC, `ios` and `macos` on a Mac. Delegate Android to a linked Windows agent when available and run Apple targets in parallel. Keep direct ADB on the machine hosting the lease, and follow [Android device assignment](.agents/skills/e2e-qa/SKILL.md#step-c--android-device-assignment). Respect explicit device requests.
- Use the [`e2e-qa`](.agents/skills/e2e-qa/SKILL.md) skill (backed by the project's `e2e` MCP server in [`.mcp.json`](.mcp.json) / [`tests/e2e/mcp.ts`](tests/e2e/mcp.ts)) whenever asked to QA a feature or add cross-platform E2E regression tests.

## Renderer scalability (closed renderer packages, no renderer subpaths)

- **Treat renderers (`react`, `octane`, and any future framework) as an open, scalable set.** Adding a new renderer must never require editing shared or feature packages, expanding their `exports`, or adding optional framework peers.
- **No framework gets special treatment.** Plain JavaScript with no framework and no renderer package must be able to mount and update a screen on all five targets through `@bake-native/core`.
- **No React Native compatibility.** BakeNative has no React Native compatibility mode, and a `react-native` import is a build error.
- **Keep renderers thin.** A renderer package holds only what its framework forces: component syntax, hooks, scheduling, and reconciler glue. State, geometry, `List` virtualization, keyboard, event, and value logic lives in `@bake-native/core` with its tests, adding no hop, copy, or allocation on the commit path and no new core `exports` subpath.
- **Fix behavior for every renderer.** A behavior fix goes in core, or reaches every renderer in the same PR: state where the shared logic lives and verify the same case in each renderer.
- **Keep every renderer self-contained ("closed") in its own package.** Put thin renderer-specific views inside the renderer package (e.g. `@bake-native/react/screens`, `@bake-native/octane/screens`), and publish optional libraries with an independent release cycle as dedicated `@bake-native/<renderer>-<feature>` packages (e.g. `@bake-native/react-router`, `@bake-native/octane-router`). Each binding declares its own framework as a required peer.
- **Never expose renderers as subpaths of another package** (no `@bake-native/<pkg>/react`, `@bake-native/<pkg>/octane`, etc.). Shared/capability packages (`@bake-native/core`, `@bake-native/screens`, `@bake-native/router-core`, and future feature packages) and shared registry module types (`registry/modules/*/types.ts`) must remain **renderer-agnostic**: export only framework-independent runtime/host/state primitives, specs, and types, with no `./react` or `./octane` subpaths and no renderer `peerDependencies`.
- **Keep core and tooling contracts renderer-extensible.** Do not hardcode closed `'react' | 'octane'` switches, renderer-specific subpath strings, or renderer-only parsers/checks inside `@bake-native/core`; let each renderer package implement a shared adapter/compiler contract instead.
- **Verify boundaries end-to-end.** Check exports and peers with `node tools/check-deps.ts`, and verify generated apps and packed consumers install, typecheck, and build with only the chosen renderer installed.

## Package layout and publishing

- Keep implementation files under `src/`, build-only compiler sources under `compiler/`, and tests beside their modules or under `test/`. Reserve package roots for manifests, configuration, documentation, and release metadata. Use names that describe the module's role and avoid legacy `rn-*` filenames.
- Declare **directories** in `package.json#files` (`src`, `dist`, `fonts`, `templates`, etc.). Adding a runtime module should never require editing `files`. Exclude colocated tests with a glob. List individual files only for required root metadata or configuration.
- **Never write `major` in a changeset unless the user explicitly asks for it.** BakeNative stays on 0.x, and `major` would release 1.0.0. Use `patch` or `minor`; a breaking change is `minor` and starts with `**Breaking change.**`. `tools/check-changeset.ts` and `tools/check-versions.ts` refuse `major` and 1.x.
- Check the actual `pnpm pack` tarball for missing runtime files, declarations, and assets, and for accidental inclusion of tests or build-only sources.
- No workflow, also not on a probe branch, uploads a build that contains third-party code unless it is listed in `tools/workflow-uploads.ts`.

## Package boundaries & subpaths (minimal `@bake-native/core` exports)

- **Keep `@bake-native/core` a zero-dependency runtime core.** CLI commands, build/packaging pipelines, and `@bake-native/toolchain-*` belong in `bake-native` (`bin.bake`). Shared static analysis, fail-closed checks, CSS lowering, resumable/Intl compilation, and `@tsrx/oxc` belong in `@bake-native/compiler`. Renderer-specific codegen/AOT checks belong in `@bake-native/<renderer>/compiler`.
- **Do not proliferate `exports` subpaths.** Before adding a subpath to any published package, confirm it is forced by a distinct file format (`.css`, `.json`, `.d.ts`), a distinct runtime/macro environment, or an opt-in side effect — otherwise export from `.` or an existing consolidated entry.
- **Never expose a subpath containing `test` in any published package's `exports`** (no `./test`, `./testing`, `./test-utils`, etc. — enforced by `test-subpath` in `tools/check-deps.ts`). Publish user-facing testing utilities as dedicated renderer-bound packages (`@bake-native/testing-react`, `@bake-native/testing-octane`, etc.) instead of adding test subpaths to runtime packages.
- **Keep renderer exports consolidated.** Use the root for shared components and hooks, `./compiler` for build-time helpers, and `./renderer` for native mounting. For direct host access, import `reactRenderer` from `@bake-native/react/renderer` in Node or use `@bake-native/octane/signal` for Octane. Use `@bake-native/core/host` for shared scenario helpers.
- **Keep `@bake-native/core` bounded to its 7 exports** (enforced by `core-exports` / `core-no-bin` in `tools/check-deps.ts`):
  - `.`: shared public platform APIs and cross-renderer style/config types.
  - `./host`: the single side-effect-free internal bridge for renderers, routers, and `bake-native` — place new shared host/UI/devtools/scenario helpers here rather than minting new subpaths.
  - `./host-runtime`: Hermes-only host bridge (separate only because it relies on compile-time Vite `__BAKE_*__` macros).
  - `./ui.css`, `./native-globals`, `./tsconfig.native.json`, `./package.json`: non-JS asset, type-only, tsconfig, and manifest entries.
- **Never add CLI, per-file internal, or React Native-named subpaths** (e.g. `./cli`, `./compiler`, `./fingerprint`, `./rn-apis`, `./rn-style`, `./signal/*`, `./swift-ui`, `./devtools`) back to `@bake-native/core`.

## Core decoupling (no third-party shims or compat stand-ins in core)

- **Never add third-party library shims, compat layers, or build-time stand-in modules** — neither React Native / Expo libraries (`expo-router`, `expo-camera`, `react-native-unistyles`, `react-native-reanimated`, `@gorhom/bottom-sheet`, `@legendapp/list`, `react-native-mmkv`, `react-native-keyboard-controller`, etc.) nor third-party browser/DOM UI libraries (`@radix-ui/*`, `vaul`, `cmdk`, `embla-carousel-react`, `input-otp`, `react-day-picker`, `react-resizable-panels`, `sonner`, `next-themes`, etc.) — into `@bake-native/core`, `@bake-native/react`, `@bake-native/octane`, or `@bake-native/compiler` (enforced by `third-party-compat` in `tools/check-repo-rules.ts`). Keeping core free of third-party SDK and UI library emulation prevents tight coupling and version-chasing.
- When porting an app (e.g. `examples/codex-relay`) or authoring UI components in BakeNative, use BakeNative's own primitives (`@bake-native/react` / `@bake-native/octane`, the 14 core primitives, ARIA accessibility props, Tailwind CSS, registry modules, and generic native views like `BakeCameraView` / `BakeWebView`) or libraries that run cleanly on those primitives without core stand-ins.
- Add to BakeNative core only **general-purpose, vendor-neutral capabilities** (layout/CSS/rendering parity, native host views, standard web/JS/TS tooling like `tsconfig.json` `paths`, or shared primitive capabilities) exposed by real app needs.

## Zero-hop `NativeHostConfig` invariants

- **No op-stream buffers or shadow-tree diffs.** Hermes JSI mutates `bake_node*` directly with 14-bit dirty masks. `bake-core` drives native hosts through the single `bake-host::NativeHostConfig` contract (`Doc<H: NativeHostConfig>` static dispatch for Rust hosts such as GPUI and `MockHostConfig`; 0-hop `CHostVTable` C function pointers on iOS; 0-hop vtable with single `on_commit_end()` JNI batch flush on Android).
- **Preserve every 0-hop fast path.** `ViewRef` GPU overrides (`set_transform_direct` / `set_opacity_direct`) bypass layout and reconciliation; a new text in a `<Text>` with a fixed width and height runs no layout, unless the text sticks out of its box and this changes how far something around it can scroll or how high the page is, or its flex container has squeezed the box so that its size depends on the words; `.baked` first-screen snapshots load directly into `NativeHostConfig`; and `HostNodeKind::List` keeps native `UICollectionView` (iOS) / `RecyclerView` (Android) recycling first-class via `set_list_config` and `list_scroll_to`.
- **Single UA layout rule (W3C CSS Flexbox + CSS initial values).** `<View>` and `<view>` carry only three UA-origin declarations across all five targets and renderers: `display: flex`, `flex-direction: column`, and `box-sizing: border-box`. Every other property keeps its W3C CSS initial value (`flex-shrink: 1`, `flex-basis: auto`, `flex-grow: 0`, `min-width: auto`, `min-height: auto`, `align-items: normal`, `align-content: normal`, `justify-content: normal`, `position: static`, `overflow: visible`, `z-index: auto`), and raw text inside `<View>` forms an anonymous flex item per CSS Flexbox §4. An app that wants React Native layout behavior (`flexShrink: 0`, `minWidth/minHeight: 0`, `position: relative`, `alignContent: flex-start`) writes it as explicit styles; it never goes in engine UA defaults.

## Host semantics and hop budget

- **Hosts do not decide semantics.** Implement new behavior in the Rust core first.
  Hosts apply core-resolved `box`, `decoration`, `effect`, `clip`, and `text-run` commands.
  They never interpret CSS values, text layout, or decoration rules. Hosts own OS bindings
  for IME, accessibility, native scrolling and lists, media, windows, and platform widgets.
  Document which OS constraint requires each host-only behavior fix.
- **Share one Rust-owned `Doc`.** JS, core, and hosts use pointers or handles to the same
  nodes. Never build a second tree or reconcile and diff a shadow tree or DisplayList.
  Store derived paint and text commands on each node or key them by node. Recompute them
  in place only for signaled nodes, using the 14-bit dirty mask. Direct `ViewRef` writes
  (`set_transform_direct`, `set_opacity_direct`) trigger neither layout nor command recomputation.
  Generate static typed accessors and setters over the shared layout with zero wrapper objects.
- **Enforce the hop budget before merge.** For each hot path (`ViewRef` transform and opacity,
  prop commit, layout apply, text measure, scroll and list recycling, event dispatch), keep
  boundary crossings, thread hops, copies, and steady-state allocations at or below `origin/main`.
  Verify A1–A7 (at most 3% regression), Android steady-state allocations (0 B per commit),
  and CoinList and Bouncing Balls p95 and p99 against that baseline.

## Native parts and over-the-air updates

- **Never drop a native part because the app does not use it today.** An over-the-air update replaces the bundle
  (JavaScript, CSS, assets), never the installed binary. Example: an app ships without a `fetch()` call, and a later
  update adds one. If the build had dropped the native network code, that update would fail on every installed app.
  So the native side of `fetch()` and of every other built-in API is in every binary.
- **A native part is optional only when the app names it itself**, in `bake.config.ts` or with `bake add`, as for large
  parts such as extra `Intl` APIs. Never infer the list from what the code uses. Use without the opt-in is a build
  error that names the setting.
- **Unused JavaScript may be dropped**, because each update brings its own. The bundle must carry all JavaScript that
  its code needs. When the build cannot tell whether an API is used, it keeps it.
- **`bake release check` is the safety net, not a reason to drop a part.** It must refuse an update that needs a
  native part which the shipped binary does not have.

## Brownfield roots (offset and smaller than the window)

- **Never assume the root fills the window or starts at its top-left.** An embedded root can sit under a
  navigation bar, inside a card, or beside other native views, and one window can hold several roots.
  Native desktop roots also start below the title bar.
- **Give apps window coordinates.** Pointer `clientX`/`clientY`, `getBoundingClientRect()`,
  `measureInWindow()` and `<Modal>` share one origin, the OS window. Core hit testing stays root-relative
  and is converted once, where the value reaches JS. Do not add new screen-based or root-based values.
- **Compute overlap from converted frames, never from the screen size.** Keyboard, safe-area and bar insets are
  the part that really covers the root, or covers the Modal when the content is in one. Recompute them when
  the host moves or resizes the root. Do not size a mounted root from `UIScreen.main.bounds` or `DisplayMetrics`.
- **Stay inside the root.** Only a `<Modal>` or an OS-presented sheet may cover native views outside the root.
  An embedded card must not change the host's navigation bar, focus or system bars.
- **Test it.** A change to position, size, insets, keyboard, overlays, focus or scrolling needs a test with a root
  that is offset and smaller than the window on iOS and Android. A full-window test does not prove it.

## Primitive & CSS subset standards (W3C/WHATWG strict subset, standard-itself dependencies)

- **14 core primitives + RN/Lynx-sized W3C CSS subset.** Native targets implement the 14 core primitives (`View`, `Text`, `Image`, `ScrollView`, `List`, `TextInput`, `Switch`, `Slider`, `ActivityIndicator`, `Modal`, `Svg`, `WebView`, `Custom`, `Root`) and a deliberately small RN/Lynx-sized CSS subset (box model, flexbox, `position: relative | absolute | sticky`, inset, `z-index`, `overflow`, color/background-color/linear-gradient, border-radius, box-shadow, opacity, transform, `Text` typography/line-clamp, basic transition/animation, CSS variables, simple selectors, `@media`, `:active`/`:focus`/`:disabled`). Grid, `@container`, `@layer`, complex pseudo-elements, `mask`, `filter`, HTML document tags (`table`, `fieldset`, `inline_ifc`, CSSOM `offsetLeft/Top`), unsupported `display` values (`inline`, `table*`), and third-party RN libraries fail closed by default (`native/rust/crates/bake-css/src/support.rs` and `packages/core/src/native-support.json`) unless proven app demand warrants adding them with standard W3C semantics.
- **Strict subset, never a fork — a deliberately small RN/Lynx-sized CSS subset with W3C/WHATWG semantics (Chromium reference); everything else fails closed.** Unitless numeric style values map to CSS `px` (= `dp`), and style precedence follows standard CSS cascade + inline `style` + `ViewRef`.
- **Zero-deps by default; standard-itself dependencies are acceptable.** Keep runtime packages and Rust core crates dependency-minimal and free of third-party framework or UI library shims. An external dependency is acceptable only when **the dependency itself is a canonical implementation of an open web/computing standard** (e.g. WHATWG URL `url`, CSS layout `taffy`, W3C CSS Syntax `cssparser`, CSS Color 4 `cssparser-color`, Selectors 4 `selectors`) where hand-rolling risks spec drift. Every adopted standard crate must:
  1. Map directly to a named W3C, WHATWG, or Unicode standard (never a framework, bundler, or UI library).
  2. Cross-compile cleanly across iOS, Android, macOS, Windows, and `bake-wasm`.
  3. Keep release binary size impact acceptable (measured under LTO + strip) and satisfy license notices (`tools/release/third-party.ts`).
- **Prefer engine semantics over compiler lowering hacks.** Avoid build-time CSS rewrites that approximate cascade or runtime semantics when the spec can be implemented directly in `bake-css`.
- **Verify against standards (WPT + Chromium differential), model oracles, and 5-platform E2E.** CSS parser, cascade, value, and layout changes for the supported subset must be verified against WPT conformance suites (`tests/conformance/wpt/`) and Chromium differential checks (using the same 3 UA declarations on `div` for `<View>` trees), tracking known temporary gaps explicitly in conformance `xfail.json` manifests (zero stale entries allowed), alongside Rust & `@tanstack/oracles` model oracles (zero-gap) and the 5-platform E2E suite.

<!-- BEGIN @tanstack/oracles (template 4) -->

## Oracle tests

This repository tests its design with `@tanstack/oracles`. An oracle
captures the code's design as laws and enforces them against an independent
model. Work oracle first, production second. For BakeNative the usual
independent model is what the web standard specifies (WHATWG URL, Fetch,
EventTarget, structuredClone, etc.), so native output matches the standard.

**Who owns what.** The laws belong to the people who maintain this
repository: what the code promises, the authority for each promise, and its
limits. Propose a law, but do not adopt or change one without their
approval. The production code that the oracles own is yours. Whenever you
change it, do a good job, not a minimal or lazy one: the fast, small,
elegant version, as an optimizing compiler for the oracle would write it.
Anything that keeps every oracle passing is allowed, so a big refactor is
fine when it makes the code better; the oracle is the review. Keep it in
proportion to the task: improve the code the work touches, and when you see
a larger win elsewhere, offer it instead of turning the task into a long
optimization project.

**How the work goes.**

- **Probe first.** Before you propose anything, call the real code with
  small scripts and show what they print. Every law and every finding comes
  with a probe that can be rerun.
- **Propose the laws, then build only the approved ones.** Each law is a
  "For every …" sentence with where its promise is written: the docs, a
  test, or a maintainer's decision. A question nobody has decided is fine:
  state it as a limit.
- **Red first, like TDD, but the oracle goes red.** A bug becomes a law and
  a history that fail on the unchanged code. Then fix production at once,
  and show the run going green.
- **Never weaken or quarantine an oracle:** no skip, no `test.fails`, no
  loosened expectation, no switch that turns a check off.
- **Build the strongest model the laws need.** Compare every observable
  result they speak about. The model states the rule a user relies on,
  never the code's algorithm, even when the docs describe that algorithm.
  Give each law a calibration: a wrong answer the check must reject.
- **Run the oracles only through the gap check, never Vitest alone.** It
  prints each test file's result first, then each gap as it is judged, and
  ends with one `oracle-gaps: done` line. A run
  can take minutes: start it in the background with output to a log at a
  path of its own (never a fixed path under `/tmp`), and read the new lines
  every few seconds, acting on a failure first. Stop a
  run only by the process ID you recorded, never by name.
- **Green is not done.** A gap is a change to the owned code that no law
  notices. There are no equivalent mutants: never call one equivalent.
  Widen the histories or the check until the oracle sees it, and keep going
  until a bug or a design question turns up.
- **Report classes of bugs:** the rule broken, and the measured share of
  generated inputs that break it. Never call one minor.

**Skills.**

- To explore an area of the code (or the whole repository), find where an
  oracle would help, or propose a new one, read
  `node_modules/@tanstack/oracles/skills/oracles-explore/SKILL.md` in full
  and follow it.
- Before you create or change an oracle, or change production code that an
  oracle owns, read `node_modules/@tanstack/oracles/skills/oracles-design/SKILL.md`
  in full and follow it.
- Before you review oracle work, read
  `node_modules/@tanstack/oracles/skills/oracles-review/SKILL.md` in full.
- Before you act on review findings, read
  `node_modules/@tanstack/oracles/skills/oracles-evaluate-review/SKILL.md` in
  full.
- Lint: not available here (the repository lints with oxlint and uses TypeScript 7, which
  `@tanstack/eslint-plugin-oracles`' parser does not support yet).
- Typecheck each oracle file after you edit it (Vitest strips types without
  checking them).
- Oracle files: `packages/**/*.oracle.test.ts`, `tools/**/*.oracle.test.ts`, `tests/**/*.oracle.test.ts`
  (`vitest.oracle.config.ts`). Gap check: `pnpm oracles` (its one `--source` lists each
  owned file, separated by commas), e.g. `pnpm exec oracle-gaps --package . --config vitest.oracle.config.ts --seed 20261210 --source packages/core/src/web-url.js,packages/core/src/web-headers.js`.
  A second `--source` replaces the first: check "Inputs: N source files" in the report.

<!-- END @tanstack/oracles -->
