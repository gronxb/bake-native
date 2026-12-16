---
name: e2e-qa
description: >-
  Interactively QA any BakeNative feature or brownfield catalog screen using the
  project's `e2e` MCP server (`.mcp.json` / `tests/e2e/mcp.ts`) across web,
  Windows, macOS,
  Android, and iOS, visually inspect screenshots, fix real core/host/runtime
  bugs first, and lock in five-platform regression tests under
  `tests/e2e/scenarios/` (registered in `tests/e2e/scenarios.ts`, run with
  `pnpm e2e:<platform>`). Use whenever
  asked to write E2E tests for a feature, QA a catalog app or component library,
  reproduce a device bug, or prevent interaction, keyboard, accessibility, or
  visual regressions.
---

# BakeNative E2E QA & Regression Skill (`e2e` MCP)

Use this workflow whenever asked to QA a feature or write E2E tests for BakeNative.
The goal is a **closed loop**: interactively walk the real app via `e2e` MCP, visually
inspect every state, fix any underlying core/host bugs cleanly, and commit deterministic
E2E regression tests that run on all five platforms (`pnpm e2e:ios|android|web|macos|windows`).

---

## 1. Non-Negotiable Rules

1. **One config, five commands (enforced by `tools/check-repo-rules.ts`):**
   - **Never** create another `tests/e2e/e2e*.config.*` file or `e2e:*` script. The only config is
     `tests/e2e/e2e.config.ts`; it collects `scenarios/**` and `platform/**` by itself.
   - Register new screens in `tests/e2e/scenarios.ts` (`SCENARIOS`). Open them in specs with
     `openScenario({ app, device, platform }, '<id>')` and tag with `scenarioTags('<id>')`.
   - Put the test in `tests/e2e/scenarios/<feature>/`: it declares no platform and must pass on
     all five. Only when a difference is the platform's nature, put it in
     `tests/e2e/platform/<feature>/` with `...only(['ios', 'android'], 'why')` from
     `tests/e2e/support/platform.ts`. A common test failing on one platform is a product gap to fix,
     not a reason to move it.
   - `pipeline.*.config.ts` files are measurement pipelines, not E2E: never add screen checks there.
2. **Fix core/host root causes — never paper over bugs:**
   - When QA uncovers broken rendering, clipping, transforms, accessibility roles,
     focus, or IME/keyboard handling, fix the real cause in BakeNative core or the
     native host (`native/rust/crates/bake-core`, `bake-host-android`,
     `native/android/bakenative`, `native/uikit`, `packages/core`, `packages/react`).
   - Add a native/core unit test for every host/core bug fixed (e.g., `BakeUnitTest.kt`,
     `BakeUIKitTests.swift`, `cargo test`), then guard the end-to-end flow in `.e2e.ts`.
   - Never add third-party RN/Expo shims to core, and never skip or weaken assertions.
3. **Verify BOTH interactions AND visuals:**
   - Accessibility/locator checks alone miss visual bugs (sheared transform cracks,
     clipped `ring-1`/`box-shadow`, misaligned overlays, keyboard overlap).
   - Inspect screenshots during MCP QA and add pixel or geometry assertions to `.e2e.ts`
     whenever guarding a rendering/layout bug (see `tests/e2e/holo-cards/tilted-seam.e2e.ts`).

---

## 2. Project `e2e` MCP Setup

The repository ships a default `e2e` MCP server:

- Config: `.mcp.json` → `node tests/e2e/mcp.ts`
- Launcher: `tests/e2e/mcp.ts`
  - Invokes `e2e mcp` directly via Node (no `pnpm` stdout banner noise that corrupts JSON-RPC).
  - Prepends `tests/e2e/node_modules/.bin` to `PATH` so `agent-device` resolves reliably.
  - Defaults `--config` to `tests/e2e/e2e.config.ts`.
  - Auto-detects a single attached non-reserved Android device via `adb devices -l` and sets
    `E2E_ANDROID_SERIAL` + `E2E_ANDROID_DEVICE` when unset.

If the `e2e` MCP server is available in your tool list, drive the app live:

1. **Open a session:**
   - `open_session({ target: "web" })` (or `"windows"`, `"macos"`, `"ios"`, `"android"`). A mobile target uses the
     control layer's device: start the MCP server with `E2E_IOS_CLOUD_SESSIONS` / `E2E_ANDROID_CLOUD_SESSIONS`
     (leased sessions) or `E2E_IOS_DEVICE` / `E2E_ANDROID_SERIAL` (local devices) set.
   - For debugging an existing failing test, pass `test: "<path>:<line>"` so the session stops on the failing screen.
2. **Inspect & explore:**
   - `call({ tool: "observe" })` to read the live semantic tree and node roles/names.
   - `call({ tool: "tap" | "type" | "press" | "select" | "scroll" | "navigate" | "locate", args: ... })` to exercise every interactive state.
   - `call({ tool: "screenshot" })` at key states (open overlays, tilted/animated frames, keyboard open) and inspect the rendered image for visual defects.
3. **Harvest exact test steps:**
   - `call({ tool: "test_lines" })` prints the exact replayable `e2e` lines for the actions you just performed. Copy/refine them into `tests/e2e/<scenario>/<name>.e2e.ts`.
4. **Always clean up:**
   - `close_session({ session })` before running `e2e run` CLI or switching targets.

---

## 3. Building & Running Targets

### Step A — Register the scenario

1. Extend the relevant Brownfield example for the feature. If it needs a new app, add its
   renderer and example directory to `examples/brownfield-catalog.json` first. Register its
   screen in `SCENARIOS` in `tests/e2e/scenarios.ts`. The catalog supplies the category and web path.
   ```ts
   'my-feature': scenario('react/my-feature'),
   ```
2. Write `tests/e2e/scenarios/my-feature/<name>.e2e.ts` (no config edit: `e2e.config.ts` collects it).
   Pass `{ tags: scenarioTags(id) }` to the test and open the same id with `openScenario`.
   Assert an observable state change. Branch with `isMobile` / `isDesktop` / `isWeb` only where the
   input or the platform's role name differs, never to assert less.
3. Check the gate (layout and coverage of every catalog screen on all five targets, no device):
   `pnpm exec vitest run tests/e2e/scenarios.test.ts`. See what a target would run with
   `pnpm --filter @bake-native/e2e-tests exec e2e list --target ios --tag react/my-feature`.
4. Use `--tag input` for a category or `--tag react/my-feature` for one screen. For a test that
   verifies accessible names, roles, states or focus restoration, use `[...scenarioTags(id), 'a11y']`
   so `--tag a11y` collects it. Model QA goes under `tests/e2e/agent-qa/` (`E2E_AGENT_QA=1`). Run
   Chromium reference comparisons separately with `parity5`.

### Step B — Build and run on Web first (fast feedback)

1. Build the example's web output:
   ```bash
   node tests/e2e/prepare.ts web --only examples/my-feature
   ```
2. Run the scenario on Web:
   ```bash
   pnpm e2e:web scenarios/my-feature --reporter list
   ```
3. Then the desktop targets on matching machines (Windows PC, Mac):
   ```bash
   node tests/e2e/prepare.ts windows --only examples/my-feature   # needs Hermes: BAKE_HERMES_ARTIFACTS or pnpm hermes:windows
   pnpm e2e:windows scenarios/my-feature --reporter list
   node tests/e2e/prepare.ts macos --only examples/my-feature
   pnpm e2e:macos scenarios/my-feature --reporter list
   ```
   When several runs share one checkout, give each `--output .e2e/<name>/<platform>`, and for a
   desktop target also `E2E_DESKTOP_RUN=<name>`.

### Step C — Android device assignment

1. On the home farm, assign Android to a linked Windows agent while the Mac runs Apple tests.
   In T3, use `t3_environment_links`, match the project by Git remote, then use
   `delegate_task` with that `target.environmentId` and `target.projectId`. Send the exact
   commit, suite and assigned tests. Verify the SHA and preserve existing edits on both hosts.
   If Windows is unavailable, run the outstanding tests on an eligible home worker.
2. On each worker, use a unique session per device. Run these commands in order and put
   close and disconnect in cleanup so both are attempted even if setup or testing fails.
   ```sh
   agent-device connect --remote-config ~/.simlock/agent-device-farm.json --session <session>
   agent-device open --platform android --no-test-ime --session <session> --json
   # Build, install and test here with E2E_ANDROID_CLOUD_SESSIONS=<session>.
   agent-device close --session <session>
   agent-device disconnect --session <session>
   ```
   Never pass `--serial` or `--udid` to Simlock or create an AVD. Use a physical or local
   device only when explicitly requested.
3. For direct ADB, verify that the lease belongs to this worker. Serials can repeat across
   machines. Set `E2E_ANDROID_SERIAL` from the open result's `data.serial`, and set
   `E2E_ADB_SERVER_SOCKET` and `ADB_SERVER_SOCKET` to `tcp:127.0.0.1:<port>` using this
   worker's `~/.simlock/adb-server.json`. Confirm the leased device and APK before capture.
   If remote `device.exec` is forbidden, run on the lease host without changing permissions.
4. For Brownfield, build once with `node tests/e2e/prepare.ts android --abis <abi>` for the leased
   device's ABI (it runs `examples/android-brownfield/make.ts --e2e --no-run`; reuse unchanged
   stages with that script's `--skip-rust`, `--skip-bundles` or `--only <bundle-name>` only after a
   full build). On Windows load MSVC before Git Bash for Rust builds. The run installs the APK where
   it is missing. From the repository root run
   `E2E_ANDROID_CLOUD_SESSIONS=<session> pnpm e2e:android`, and add `--tag <category>` for one category.
5. For parity5, set `BAKE_ANDROID_ABIS` for the lease and run
   `node tests/e2e/parity5/build.ts --targets web,android`. Install `com.bakenative.demo`
   with the same session. In `tests/e2e` run
   `pnpm exec e2e run --config pipeline.android-legs.config.ts --grep 'parity5 android: .*' --output .e2e/<run>`
   (a measurement pipeline, not E2E; one leased session in `E2E_ANDROID_CLOUD_SESSIONS` and its `E2E_ANDROID_SERIAL`).
   With two workers, give each its own checkout or artifact directory and lease. Split by
   replacing the grep pattern with one per worker, keeping `PARITY5_ONLY` unset.

   - Windows runs `parity5 android: .+-(tablet|desktop)$`.
   - The second host runs `parity5 android: (.+-phone(-native)?|SwiftUI is iOS / macOS only)$`.

   Return the SHA, device, selected test names, verdicts and artifact paths per worker.
   Compare the union by name against the full Android selection at that SHA. Check for
   duplicates, missing results, execution errors and missed injected differences separately.
   Requeue unfinished cases and keep the original reports.

### Step D — Run on iOS

On a Mac, build the host with `node tests/e2e/prepare.ts ios`. Use the same Simlock session
lifecycle with `--platform ios` and run `E2E_IOS_CLOUD_SESSIONS=<session> pnpm e2e:ios` (the run
installs the build where it is missing). With a local simulator, set `E2E_IOS_DEVICE=<udid>` instead.

### Step E — Hosted devices (CI)

`E2E_CONTROL=expo` swaps only the control layer: the same `pnpm e2e:ios` / `pnpm e2e:android` run on
Expo-hosted devices with `EXPO_TOKEN`, `E2E_EXPO_PROJECT_ID` and `E2E_IOS_BUILD_ID` /
`E2E_ANDROID_BUILD_ID`. `.github/workflows/e2e.yml` runs all five commands by hand; see
`tests/e2e/README.md`.

---

## 4. Cross-Platform Writing Guidelines & Gotchas

1. **Platform ARIA role differences:**
   - **Web**: full ARIA roles (`button`, `checkbox`, `switch`, `radio`, `tab`, `option`, `combobox`, `menuitem`, `menuitemradio`, `menuitemcheckbox`, `textbox`).
   - **Android**: `checkbox`, `switch`, `radio`, `textbox`, `menuitem` (via `roleDescription = "menu item"` for `menuitem`, `menuitemcheckbox`, `menuitemradio`); `tab` and `option` expose as `button`.
   - **iOS (UIKit)**: `checkbox`, `switch`, `tab`, `option` expose as `button`; `menuitem*` exposes as `menuitem`.
   - **macOS / Windows (desktop host)**: report the ARIA role itself, like the web.
   - Use `ariaRole(platform, aria, mobile)` from `tests/e2e/support/platform.ts`, or a small `control(screen, platform, role, name)` helper (see `tests/e2e/scenarios/react-shadcn/interactions.e2e.ts`), instead of duplicating test bodies per platform.
2. **Mobile soft keyboard & IME inputs:**
   - Whenever testing forms/inputs on mobile, cover real `inputMode` (`email`, `search`, `numeric`, `tel`), `type="password"`, `enterKeyHint` (`next`, `done`, `search` — note `previous` is unsupported on iOS in `packages/core/native-support.json`), Enter-key focus chaining/submit, and keyboard dismissal.
   - After `.fill(...)` on native, the soft keyboard can cover controls below the focused input. Call:
     ```ts
     if (isMobile(platform) && typeof device?.dismissKeyboard === 'function') {
       await device.dismissKeyboard();
     }
     ```
     before tapping lower fields or submit buttons.
3. **Physical pixels vs CSS px on Android:**
   - Android `boundingBox()` and `adb shell input` use physical device pixels, while Web and iOS use CSS px / points. Compute scale dynamically from `box.width` or `screencap.width` rather than hardcoding pixel distances.
   - `createAdb` from `@bake-native/testing/adb` requires an options object: `createAdb({ serial })`.
4. **Scrolling native lists before tapping:**
   - Native targets have no `scrollIntoView`. Swipe in small steps until `await entry.isVisible()` and wait briefly (~500–600ms) after swiping for scroll deceleration to settle before tapping.
5. **Visual regression checks:**
   - When fixing a rendering bug (e.g., 2D affine shear seam split, popover border/shadow clip, overlap), capture an `adb.screencap()` (or `screenshot`) in the test and assert key pixel invariants with `pngjs` so the visual defect can never regress silently.

---

## 5. Verification Checklist Before Finishing

1. Run the new/updated `.e2e.ts` specs with `pnpm e2e:<platform>` on **Web** and every platform you can reach
   (**Windows**, **macOS**, **Android**, **iOS**); say in your report which ones you could not run.
   Check the gate: `pnpm exec vitest run tests/e2e/scenarios.test.ts`.
2. Run native unit tests if you edited host/core code:
   - Android: `cd native/android && ./gradlew :bakenative:testDebugUnitTest`
   - Rust: `cargo test --manifest-path native/rust/Cargo.toml --release -p bake-core`
   - iOS (macOS): `swift test`
3. Format & lint all touched TS/TSX files:
   ```bash
   pnpm exec oxfmt --write <files>
   pnpm exec oxlint <files>
   ```
4. Run repository checks (`pnpm check` or `node tools/check.ts --base HEAD --only js-build,rules,brownfield,names,kotlin-api,e2e-helpers`) and confirm zero errors (especially `single-end-to-end-config`, `pipeline-config-list` and `end-to-end-script-names`).
