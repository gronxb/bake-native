---
name: e2e-qa
description: >-
  Interactively QA any BakeNative feature or brownfield catalog screen using the
  project's `e2e` MCP server (`.mcp.json` / `tests/e2e/mcp.ts`) across web,
  Android, and iOS, visually inspect screenshots, fix real core/host/runtime
  bugs first, and lock in cross-platform regression tests in
  `tests/e2e/scenarios.ts` and `tests/e2e/e2e.scenarios.config.ts`. Use whenever
  asked to write E2E tests for a feature, QA a catalog app or component library,
  reproduce a device bug, or prevent interaction, keyboard, accessibility, or
  visual regressions.
---

# BakeNative E2E QA & Regression Skill (`e2e` MCP)

Use this workflow whenever asked to QA a feature or write E2E tests for BakeNative.
The goal is a **closed loop**: interactively walk the real app via `e2e` MCP, visually
inspect every state, fix any underlying core/host bugs cleanly, and commit deterministic
cross-platform E2E regression tests under the single scenario config.

---

## 1. Non-Negotiable Rules

1. **Single scenario config rule (enforced by `tools/check-repo-rules.ts`):**
   - **Never** create new `tests/e2e/e2e.*.config.ts` files.
   - Always register new scenarios in `tests/e2e/scenarios.ts` (`SCENARIOS`) and add
     their `*.e2e.ts` globs to `tests/e2e/e2e.scenarios.config.ts`.
   - Open screens inside specs via `openScenario({ app, device, platform }, '<id>')`.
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
  - Defaults `--config` to `tests/e2e/e2e.scenarios.config.ts`.
  - Auto-detects a single attached non-reserved Android device via `adb devices -l` and sets
    `E2E_ANDROID_SERIAL` + `E2E_ANDROID_DEVICE` when unset.

If the `e2e` MCP server is available in your tool list, drive the app live:

1. **Open a session:**
   - `open_session({ config: "e2e.scenarios.config.ts", target: "web" })` (or `target: "android-cloud"` / `"ios-cloud"` for leased sessions).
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
2. Add the test glob to `tests` in `tests/e2e/e2e.scenarios.config.ts`:
   ```ts
   'my-feature/*.e2e.ts',
   ```
3. Pass `{ tags: scenarioTags(id) }` to the test and open the same id with `openScenario`.
   Assert an observable state change on iOS and Android. Check selection with
   `pnpm test:brownfield:list --tag input`. Run `pnpm test:brownfield` with the two installed
   app sessions in `E2E_IOS_CLOUD_SESSIONS` and `E2E_ANDROID_CLOUD_SESSIONS`. Use `--tag input`
   for a category or `--tag react/my-feature` for one screen. Group dedicated accessibility
   examples under `a11y`. For a test in another app that verifies accessible names, roles,
   states or focus restoration, use `[...scenarioTags(id), 'a11y']` to include it once in both
   selections. Keep agent QA and dedicated visual checks tagged `parity`. Run Chromium reference
   comparisons separately with `parity5`.

### Step B — Build and run on Web first (fast feedback)

1. Build the example's web output:
   ```bash
   node packages/core/dist/bake.js build --root <example-dir> --target web
   ```
   *(On Windows, if `bake-css-lint` needs rebuilding and `link.exe` is missing, load portable MSVC first: `D:\toolchains\msvc\setup_x64.bat`.)*
2. Run the scenario on Web:
   ```bash
   pnpm --filter @bake-native/e2e-tests exec e2e run --config e2e.scenarios.config.ts --target web <scenario-path>
   ```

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
4. For Brownfield, build once with `node examples/android-brownfield/make.ts --e2e --no-run --abis <abi>`
   for the leased device's ABI. Reuse unchanged stages with `--skip-rust`, `--skip-bundles`
   or `--only <bundle-name>` only after a full build. On Windows load MSVC before Git Bash
   for Rust builds. Install with
   `agent-device install com.bakenative.examples.brownfield <apk> --session <session>`.
   From `tests/e2e`, run `pnpm exec e2e run --config e2e.scenarios.config.ts --target android-cloud --workers 1 --exclude-tag parity`.
   Add `--tag <category>` for one category.
5. For parity5, set `BAKE_ANDROID_ABIS` for the lease and run
   `node tests/e2e/parity5/build.ts --targets web,android`. Install `com.bakenative.demo`
   with the same session. In `tests/e2e` run
   `pnpm exec e2e run --config e2e.android.config.ts --target android-cloud --workers 1 --grep 'parity5 android: .*' --output .e2e/<run>`.
   With two workers, give each its own checkout or artifact directory and lease. Split by
   replacing the grep pattern with one per worker, keeping `PARITY5_ONLY` unset.

   - Windows runs `parity5 android: .+-(tablet|desktop)$`.
   - The second host runs `parity5 android: (.+-phone(-native)?|SwiftUI is iOS / macOS only)$`.

   Return the SHA, device, selected test names, verdicts and artifact paths per worker.
   Compare the union by name against the full Android selection at that SHA. Check for
   duplicates, missing results, execution errors and missed injected differences separately.
   Requeue unfinished cases and keep the original reports.

### Step D — Run on iOS

Use the same Simlock session lifecycle with `--platform ios`, the installed iOS Brownfield
app and `E2E_IOS_CLOUD_SESSIONS=<session>`. When the leased simulator lives on the local host
(verify `data.device_udid` is listed by `xcrun simctl --set <data.ios_simulator_device_set> list devices`),
also set `E2E_IOS_DEVICE` and `E2E_IOS_DEVICE_SET` so screenshots use local `simctl` without
proxy artifact downloads. Run the scenario command with `--target ios-cloud`.

---

## 4. Cross-Platform Writing Guidelines & Gotchas

1. **Platform ARIA role differences:**
   - **Web**: full ARIA roles (`button`, `checkbox`, `switch`, `radio`, `tab`, `option`, `combobox`, `menuitem`, `menuitemradio`, `menuitemcheckbox`, `textbox`).
   - **Android**: `checkbox`, `switch`, `radio`, `textbox`, `menuitem` (via `roleDescription = "menu item"` for `menuitem`, `menuitemcheckbox`, `menuitemradio`); `tab` and `option` expose as `button`.
   - **iOS (UIKit)**: `checkbox`, `switch`, `tab`, `option` expose as `button`; `menuitem*` exposes as `menuitem`.
   - Use a small `control(screen, platform, role, name)` helper (see `tests/e2e/react-shadcn/interactions.e2e.ts`) instead of duplicating test bodies per platform.
2. **Mobile soft keyboard & IME inputs:**
   - Whenever testing forms/inputs on mobile, cover real `inputMode` (`email`, `search`, `numeric`, `tel`), `type="password"`, `enterKeyHint` (`next`, `done`, `search` — note `previous` is unsupported on iOS in `packages/core/native-support.json`), Enter-key focus chaining/submit, and keyboard dismissal.
   - After `.fill(...)` on native, the soft keyboard can cover controls below the focused input. Call:
     ```ts
     if (platform !== 'web' && typeof device?.dismissKeyboard === 'function') {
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

1. Run the new/updated `.e2e.ts` specs on **Web** and every available native target (**Android** / **iOS**).
2. Run native unit tests if you edited host/core code:
   - Android: `cd native/android && ./gradlew :bakenative:testDebugUnitTest`
   - Rust: `cargo test --manifest-path native/rust/Cargo.toml --release -p bake-core`
   - iOS (macOS): `swift test`
3. Format & lint all touched TS/TSX files:
   ```bash
   pnpm exec oxfmt --write <files>
   pnpm exec oxlint <files>
   ```
4. Run repository checks (`pnpm check` or `node tools/check.ts --base HEAD --only js-build,rules,brownfield,names,kotlin-api,e2e-helpers`) and confirm zero errors (especially `single-end-to-end-config`).
