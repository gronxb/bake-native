# E2E tests

BakeNative checks what a screen does with one scenario set on five platforms. This page is the
operator guide: how to build, run and read the suite on each platform, locally and in CI.

## Run a platform

Run these from the repository root. Each runs [`e2e.config.ts`](e2e.config.ts), the only E2E
config, on one target:

```sh
pnpm e2e:web
pnpm e2e:windows
pnpm e2e:macos
pnpm e2e:ios
pnpm e2e:android
```

Extra arguments pass through to `e2e run`:

```sh
pnpm e2e:web scenarios/router --reporter list          # one folder
pnpm e2e:web --grep "opens the dialog"                 # by test name
pnpm e2e:ios --tag input                               # one catalog category
pnpm e2e:ios --tag react/keyboard                      # one screen
pnpm e2e:android --tag a11y                            # accessibility checks
pnpm e2e:ios --tag parity                              # Chromium visual parity checks
pnpm e2e:web --last-failed                             # what failed last time
pnpm e2e:web --output .e2e/my-run/web                  # a report directory of your own
pnpm --filter @bake-native/e2e-tests exec e2e list --target ios   # what would run, no device
```

A path on the command that matches no test (a misspelled folder, a file without its ending, a `file:line`
without a test) ends the run with an error that names it, before any device or browser starts.
A path whose tests are all for other platforms is not reported.

Reports go to `tests/e2e/.e2e/` (`report.json`, `junit.xml` with `--reporter list,junit`,
`perf-trace.json`, `perf-summary.md`, `results/` with screenshots and per-test `trace.md`, and
`parity/` with visual diff artifacts). When several runs share one checkout, give each its own
`--output`.

## Build what a platform runs against

`prepare.ts` builds the catalog examples and the host for one platform. It skips bundles that are
already up to date:

```sh
node tests/e2e/prepare.ts web                          # every example's dist/web
node tests/e2e/prepare.ts windows                      # dist/windows + the host in .out/desktop/windows/
node tests/e2e/prepare.ts macos                        # dist/mac + .out/desktop/mac/BakeNative E2E.app
node tests/e2e/prepare.ts ios                          # the Brownfield app for the iOS Simulator
node tests/e2e/prepare.ts android                      # the Brownfield release APK
node tests/e2e/prepare.ts web --only examples/router   # one example (or a screen: react/router)
node tests/e2e/prepare.ts windows --skip-host --only examples/router
node tests/e2e/prepare.ts web --list                   # the plan, nothing built
```

`--skip-bundles` builds only the host; `--force` rebuilds bundles that are up to date; `--help`
lists every option. Native builds need Hermes: `pnpm hermes` (macOS) or `pnpm hermes:windows`, or
set `BAKE_HERMES_ARTIFACTS` to an existing Hermes build.

## Layout

| Path | What goes there |
| --- | --- |
| `scenarios/<feature>/*.e2e.ts` | Common tests. They declare no platform and must pass on all five. |
| `platform/<feature>/*.e2e.ts` | Tests bound to some platforms, each with `...only([...], 'why')` from `support/platform.ts`. |
| `agent-qa/**` | Model QA, collected only with `E2E_AGENT_QA=1`. |
| `scenarios.ts` | The scenario registry: `SCENARIOS`, `scenarioTags(id)`, `openScenario(fixtures, id)`. |
| `scenarios.test.ts` | The gate: layout rules and coverage of every catalog screen on every target. |
| `targets/` | One file per target: which engine and which app. |
| `control/` | Where a mobile device or a desktop host comes from. |
| `prepare.ts`, `prepare/` | The builds each platform needs. |
| `pipeline.*.config.ts` | Measurement pipelines, not E2E (see [Pipelines](#pipelines)). |

### Common first, platform tests as the exception

The suite is developed for the intersection of the five platforms, and it fails closed. A test
under `scenarios/` that fails on one platform shows where that platform is not respected yet: fix
the product (host, engine or runtime). Move a test to `platform/` only when the difference is the
platform's nature, and say why:

```ts
import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';

test(
  'the soft keyboard moves to the next field',
  { tags: scenarioTags('keyboard'), ...only(['ios', 'android'], 'drives the soft keyboard') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'keyboard');
    // ...
  },
);
```

A common test may branch with `isMobile`, `isDesktop` or `isWeb` where the input differs (a swipe
on touch, the wheel on desktop) or the platform names a role differently (`ariaRole`). It never
asserts less on one platform. Tests of accessible names, roles, states or focus add the `a11y` tag:
`[...scenarioTags(id), 'a11y']`.

### Add a screen

1. Extend the Brownfield app, or add a focused example to `examples/brownfield-catalog.json` with
   its `category`.
2. Register its `renderer/id` in `SCENARIOS` in `scenarios.ts`. Declare `unavailable` only where
   the screen cannot exist on a platform.
3. Write the test under `scenarios/<feature>/` with `scenarioTags(id)` and `openScenario`.
4. Check the gate, then build and run it:

```sh
pnpm exec vitest run tests/e2e/scenarios.test.ts
node tests/e2e/prepare.ts web --only examples/my-feature
pnpm e2e:web scenarios/my-feature
```

## Where the app runs: the control layer

Specs never read device settings. `control/` and `targets/` decide where each target's app runs,
so the same commands work on a developer machine, on the device farm and in CI.

| Target | App | Where it runs |
| --- | --- | --- |
| `web` | Chromium | This machine, serving every example's `dist/web` from the repository root. |
| `windows` | The GPUI desktop host (`bakenative-app.exe`) | This machine, driven through UI Automation. The window moves beside the mouse pointer when it opens; a pointer over it later is an error, because its moves would mix with the test's. |
| `macos` | The GPUI desktop host app | This machine, driven through the Accessibility API. |
| `ios`, `android` | The Brownfield host app | Picked by `E2E_CONTROL` (see below). |

### Mobile devices (`E2E_CONTROL`)

`E2E_CONTROL=local` (the default) uses devices of this machine or attached `agent-device`
sessions:

| Variable | Meaning |
| --- | --- |
| `E2E_IOS_CLOUD_SESSIONS`, `E2E_ANDROID_CLOUD_SESSIONS` | Attached `agent-device` sessions, one per worker (comma-separated). |
| `E2E_IOS_CLOUD`, `E2E_ANDROID_CLOUD` | `1` books devices from the farm (more when workers outnumber the sessions). |
| `E2E_IOS_CLOUD_APP`, `E2E_ANDROID_CLOUD_APP` | The build to install where the app is missing (default: what `prepare.ts` builds). |
| `E2E_IOS_CONFIGURATION` | `Debug` (default), `Optimized` or `Release`: how `prepare.ts` and the parity5 build make the iOS app, and which build a run installs. |
| `E2E_IOS_DEVICE` (+ `E2E_IOS_SESSION`, `E2E_IOS_PHYSICAL=1`) | A simulator of this machine, a pool, or a USB iPhone. |
| `E2E_ANDROID_SERIAL`, `E2E_ANDROID_DEVICE` (+ `E2E_ANDROID_SESSION`) | An emulator or phone of this machine, or a pool. |
| nothing | The engine takes a free booted device. |

`E2E_CONTROL=expo` leases hosted simulators and emulators from
[Expo Simulators](https://e2e.com/docs/integrations/eas), one per worker:

| Variable | Meaning |
| --- | --- |
| `EXPO_TOKEN` | The Expo account or robot that pays for the sessions. Always set it on CI. |
| `E2E_EXPO_PROJECT_ID` | The Expo project's id (this repository has no app config that links one). |
| `E2E_IOS_BUILD_ID`, `E2E_ANDROID_BUILD_ID` | The Expo Build that Expo installs. Without one, the local build is uploaded. |

A session lasts at most 40 minutes, so set `E2E_WORKERS` to split a long suite.

### Optimized iOS app

Some faults show only in an optimized build. Build and run with the same variable. `Debug` is the default:

```sh
export E2E_IOS_CONFIGURATION=Release
node tests/e2e/prepare.ts ios
pnpm e2e:ios --tag parity
```

- `Release` is built as a user's app. It has none of the test hooks (`#if DEBUG` in Swift), so tests that read the
  layout dump cannot run on it, and parity5 and the other iOS pipelines refuse it.
- `Optimized` has the same optimizer and the hooks. Its results say `optimized, DEBUG defined`. It is not a Release
  app: an uncaught error shows on the screen, and the first commit is slower, so do not time it.
- A run on a simulator of this machine prints an `app:` line with the form that the installed app names.
  It stops when the variable is set and another build is installed. For a lease it needs the variables of
  [Animation speed](#animation-speed); without them the line says `NOT READ`.
- parity5 writes the form into each iOS cell's `report.json` and into the summary.

### Animation speed

A run starts by checking that each device plays animations at normal speed, and the run's summary
shows the result (`animation speed:` lines, `device-motion.txt`).

- **Android phone:** only read, never changed. The run stops when a scale in use is not 1.
- **Android emulator:** the three animation scales are set to 1, the values in use are read back from
  `dumpsys window windows`, and the run stops when one is not 1. `settings get` is no proof: after
  `settings delete` it says `null` while Android keeps the last value. A display size, density or
  font scale that a stopped run left behind is removed too, and the line names it.
- **iOS simulator:** the run stops when Reduce Motion or Slow Animations is on.
- **`NOT READ`:** this machine cannot ask the device (apksim, Expo, a USB iPhone, a leased device
  without its adb server or device set). Such a run is no evidence for motion or times.

A run on a leased device whose times or pictures count needs these variables; without them the line
says `NOT READ`. The session alone is not enough: it names neither the device set nor the adb server.
Start the run on the machine that hosts the lease.

| Lease | Variables | Where the values come from |
| --- | --- | --- |
| iOS | `E2E_IOS_DEVICE`, `E2E_IOS_DEVICE_SET` | The lease's `device_udid` and `ios_simulator_device_set` |
| Android | `E2E_ANDROID_SERIAL`, `E2E_ADB_SERVER_SOCKET` | The lease's `serial` and the farm's adb server |

A test that needs another speed runs only on an emulator and uses `withAnimationScales` (`support/animation-scale.ts`), which
puts the old one back, also after a failure or a stop signal such as Ctrl+C. When the terminal is
closed or the process is killed, the test's speed can stay in use; the next run's start check
repairs it.

### Android keyboard

`agent-device` has a test keyboard that accepts text but shows no window, so a test of what the keyboard
covers fails with it. A run on an Android emulator stops at the start when that keyboard is in use, and
prints the commands that bring the real one back. Otherwise a `keyboard:` line names the keyboard.

- Open every session with `--no-test-ime`. The option does not switch off a test keyboard that is
  already on; closing the session does.
- The start check does not see a device whose line says `NOT READ`.
- The mobile engine keeps the device keyboard during warm-up, relaunches and links. After opening
  the Android host, the runner reads the keyboard again where it has access to the device's adb
  server. A `SETUP` failure names the helper if it became active after the start check.

### iOS keyboard

A simulator can keep the on-screen keyboard down while a field has the focus, and every test that waits for
the keyboard then fails. The Mac's "Connect Hardware Keyboard" does not show it. A run stops at the start when
the simulator's `AutomaticMinimizationEnabled` is 1, and prints the command that changes it. The run itself
changes nothing. Otherwise a `keyboard:` line says what the simulator answered.

- `NOT READ` means the same as for the animation speed, with the same variables for a lease.
- Change the setting only on a simulator that is yours for the run, and put the old value back afterwards.

### What apksim cannot prove

`apksim` runs Android apps without an emulator. Use it first for: the app starts, layout, fonts, page
content, touches, and which field has the focus. For the rows below, use an emulator or a phone.
Seen with `apksim` 0.1.0; compared with an API 34 emulator.

| Not proven by `apksim` | What it does |
| --- | --- |
| Live switch to dark mode | The app stays light |
| Exact colors of images | The starter logo is blue; on the emulator it is orange |
| On-screen keyboard | It draws none. The field has the focus, but stays where the keyboard would cover it |
| Typing through a keyboard | `input text` hands the text straight to the field; no keyboard app takes part |
| Frame times and speed | It has no `gfxinfo`, and the app runs on the computer's processor |
| System bars and their insets | By default it has no bars and every inset is 0. With `--system-bars` it draws stand-ins, and the app gets real insets from them (63 px at the top, 126 px at the bottom). Use that option for every check of insets |
| Programs started on the device | `app_process` is not supported, and `adb shell` takes single commands only |

### Desktop hosts

| Variable | Meaning |
| --- | --- |
| `E2E_WINDOWS_HOST_DIR` | A directory with `bakenative-app.exe`, its probe and the Hermes DLLs (default `.out/desktop/windows/`). |
| `E2E_MACOS_APP` | A host `.app` to test instead of `.out/desktop/mac/BakeNative E2E.app`. |
| `E2E_DESKTOP_RUN` | A name for this run, so two runs of one checkout use separate launch files (letters, digits, `-`, `_`). |
| `BAKE_E2E_DESKTOP_STAGE` | macOS: where to stage the launch file and bundle when the checkout is in a folder macOS protects. |

On macOS, the app that starts `e2e` (terminal, IDE or CI agent) needs **Accessibility** and
**Screen Recording** in System Settings > Privacy & Security. Check with
`pnpm --filter @bake-native/e2e-tests exec e2e doctor --target macos`. A desktop target runs one
worker.

On macOS the tests bring the app to the front. They do not move your pointer, but do not type while they
run: the keys would go to the app under test. The runner does not notice you, so stop the run when
somebody needs the Mac.

### Other settings

| Variable | Meaning |
| --- | --- |
| `E2E_WORKERS` | Workers of a run (default: one per named mobile device, else one). |
| `E2E_FULLY_PARALLEL` | `1` runs the tests of one file in parallel too. |
| `E2E_AGENT_QA` | `1` collects `agent-qa/**` and resolves a model (`AI_GATEWAY_API_KEY`, `OPENAI_API_KEY` or `e2e login openai`; `E2E_AGENT_MODEL` overrides the id). |
| `E2E_HOSTED_DESKTOP` | `1` only in a workflow on a hosted runner. Without it, the tests of [`support/hosted-only.ts`](support/hosted-only.ts) fail on macOS and Windows before they touch anything: they use the clipboard, the keychain or the store review of the person at the computer. On the web, those that reach the clipboard fail with `--headed`: only a headless browser keeps a clipboard of its own. |

## Running locally (maintainers)

Run each command on a machine that matches its platform:

| Machine | Commands |
| --- | --- |
| The Windows PC | `pnpm e2e:web`, `pnpm e2e:windows`, and `pnpm e2e:android` through the home Simlock farm |
| A Mac | `pnpm e2e:ios`, `pnpm e2e:macos` |

For Android, lease a device with `agent-device` and hand the session to the run:

```sh
agent-device connect --remote-config ~/.simlock/agent-device-farm.json --session my-android
agent-device open --platform android --session my-android
node tests/e2e/prepare.ts android
E2E_ANDROID_CLOUD_SESSIONS=my-android pnpm e2e:android
agent-device close --session my-android
agent-device disconnect --session my-android
```

iOS works the same way on a Mac with `--platform ios` and `E2E_IOS_CLOUD_SESSIONS`, or with a
local simulator in `E2E_IOS_DEVICE`.

## CI

[`.github/workflows/e2e.yml`](../../.github/workflows/e2e.yml) runs the same five commands, one
job per platform, when started by hand (Actions > E2E > Run workflow). Each job uploads
`tests/e2e/.e2e/` as an artifact, even when tests fail.

| Job | Runner | Needs |
| --- | --- | --- |
| `e2e:web` | `ubuntu-latest` | Nothing extra. |
| `e2e:windows` | `windows-2022` | Rust and MSVC; Hermes from the cache `release.yml` builds, else built in the job. |
| `e2e:macos` | The runner that the input `macos-runner` names | A Mac whose runner has Accessibility and Screen Recording. Skipped without the input. |
| `e2e:ios`, `e2e:android` | `ubuntu-latest` with `E2E_CONTROL=expo` | `EXPO_TOKEN`, `E2E_EXPO_PROJECT_ID` and the build id. Skipped without them. |

To run a part, fill the input `tests` with the arguments of the command, such as `scenarios/registry-modules`, and
`examples` with the bundles that these tests open. The jobs for Windows and macOS set `E2E_HOSTED_DESKTOP=1` on
GitHub's own runners, never on a self-hosted one.

Only the control layer changes between a local run and CI: moving iOS and Android to hosted
devices needs the Expo secrets, not changes to tests or commands.

## Visual parity (`--tag parity`)

Lightweight Chromium visual parity checks live in `platform/visual-parity/chromium-parity.e2e.ts`
and run automatically as part of `pnpm e2e:{ios,android,macos,windows}` — or alone with:

```sh
pnpm e2e:windows --tag parity
pnpm e2e:macos --tag parity
pnpm e2e:ios --tag parity
pnpm e2e:android --tag parity
```

A page in `dist/web` counts only when its record names the checked-out commit, the present sources
(edits that are not committed too) and the files on the disk. Else it is built again; sources that
change during that build stop the run. The run prints which page it used, and `report.json` has it as
`webBuild`. Processes that share a checkout wait for each other's build. The packages count as they are
built: after a checkout, run `pnpm build` first.

Each worker shares one static HTTP server and one Playwright Chromium browser per device scale
factor. Native captures use standard E2E fixtures (`app.screenshot()`, `screen`, `openScenario`) so local devices, the device farm and
`E2E_CONTROL=expo` work identically. Desktop targets crop to the exact `402×874` client area;
iOS and Android derive their content viewport and scale dynamically from screen landmarks and inject
the Brownfield Geist fonts when the catalog screen uses them. Cross-engine glyph edge differences
are validated with Chromium's no-glyph pass (`NO_TEXT_CSS`: color mix, ink ratio and centroid shift)
without relaxing layout, box or color thresholds (`0.1%` global / `4%` per 32 CSS px tile).

Every run writes inspectable artifacts to `<output>/parity/<platform>/<scenario>/`:

- `native.png` — cropped native capture
- `chromium.png` and `chromium-notext.png` — Chromium reference captures
- `diff.png` — visual diff (red = differing pixel, green = validated glyph AA, yellow = edge AA, blue = mask)
- `report.json` — global diff %, worst 32px tiles, viewport, scale, crop rect and masks

Heavy rendering-engine parity (custom `BakeParitySans` variants, 0.5px DEBUG `LayoutDump`, Dynamic
Type `AccessibilityL`, snapshot-vs-hydrated) stays in `pipeline.parity5-*` (see [parity5/README.md](parity5/README.md)).

## Performance traces

Every `pnpm e2e:*` run writes two profiling artifacts into its `--output` directory (default
`tests/e2e/.e2e/`):

- `perf-trace.json` — Chrome Trace Event timeline (open in [Perfetto](https://ui.perfetto.dev) or
  `chrome://tracing`) showing every test attempt, `test.step(...)` phase and engine call across workers
- `perf-summary.md` — Markdown breakdown of wall time, retry overhead, slowest files, slowest tests,
  aggregate time by step API / phase (`avg`, `p95`, `max`) and slowest individual steps

Built-in `e2e` runner tracing is also available:

- `E2E_TRACE=on` (or `--trace on`; default `retain-on-failure`) writes a Markdown action trace
  (`results/<test>/trace.md`) for every test
- `--debug` prints live phase timings to stderr
- `<output>/timings.json` records per-file historical EMA durations for worker scheduling

## Pipelines

`pipeline.*.config.ts` files borrow the runner to measure something or to check an artifact. They
are not E2E and are listed in `PIPELINE_CONFIGS` in `tools/check-repo-rules.ts`. A check of what
a screen does belongs in `scenarios/` or `platform/`. Scripts run from `tests/e2e`
(`pnpm --filter @bake-native/e2e-tests <script>`); the others run with
`pnpm --filter @bake-native/e2e-tests exec e2e run --config pipeline.<name>.config.ts`.

| Config | Measures or checks | Script |
| --- | --- | --- |
| `pipeline.android-aar` | The packaged Android runtime AAR in a consumer app | |
| `pipeline.android-brownfield` | OS frames, logcat timings and screenshots of the Android Brownfield app | `pipeline:android-brownfield` |
| `pipeline.android-legs` | The Android legs of parity5, flicker, a11y trees, locales and the error overlay | `pipeline:android-legs`, `parity5:android` |
| `pipeline.android-legs-pc` | The same legs on the Windows PC's emulator | `pipeline:android-legs-pc` |
| `pipeline.bench` | Benchmarks on attached physical devices | `pnpm bench:run` (root) |
| `pipeline.clock` | The driven clock: repeated showcase runs capture the same frames | after `node clock/build.ts` |
| `pipeline.first-frame` | Tap to first frame of heavy screens | after `node first-frame/build.ts` |
| `pipeline.first-screen` | Layout shift from the first screen to the settled update | after `node first-screen/build.ts` |
| `pipeline.flicker-ios` | iOS frames from the baked first screen to the hydrated one | `flicker` |
| `pipeline.inspect` | The inspect transport of debug hosts | `inspect:build`, then `inspect` |
| `pipeline.locales` | The first screen of each locale | after `node locales/build.ts` |
| `pipeline.native-view` | An app-declared native view in hosts built with it | after `node native-view/build.ts` |
| `pipeline.parity5-ios` | parity5 cells of the iOS Brownfield app against Chromium | `parity5:ios` |
| `pipeline.parity5-rejudge` | parity5 verdicts over saved cells, no device | `parity5:rejudge` |
| `pipeline.showcase` | The showcase recordings under `docs/public/videos` | |
| `pipeline.windows` | parity5 cells and UI Automation trees on the Windows parity host | `parity5:windows` |

## App verification

From the repository root, run `pnpm install` to build the CLI. Install Chromium with
`pnpm --filter @bake-native/e2e-tests exec playwright install chromium`, then run `pnpm test:verify`.
The regression fixtures check the E2E report, accessibility and text overflow findings,
Chromium parity, and cleanup when a prerequisite fails.

To capture a local fixture with its own E2E config, run:

```sh
node tools/verify-app.ts --root <fixture> --target web --strict --json
```

The fixture uses `BAKE_VERIFY_BUNDLES` to find the freshly built bundles. Name its E2E targets
`web`, `macos`, and `ios` as needed. For macOS or iOS, add `bake.verify.ts` to the fixture.
The default exported function receives `{ target, size, width, height, bundle }`. Open a debug
host for that bundle and return `{ pid, close }` once its inspect endpoint is ready. Return the
simulator UDID as `device` for iOS. If your hook uses a separate inspect directory, return it in
`env.BAKE_INSPECT_DIR`. The hook releases its app and simulator resources in `close()`.

Reports and captures go under `.bake/verify/` in the fixture. Exit 1 reports findings in strict
mode. Exit 2 reports a build, test setup, or capture error.
