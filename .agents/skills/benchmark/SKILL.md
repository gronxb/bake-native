---
name: benchmark
description: >-
  Run Bake Native physical-device benchmarks (iOS and Android) across all
  trace-backed sections (A CoinList, B Bouncing Balls, C Cold Start, D First
  Interaction, E1 20-Screen Large App, E2 Cold-Hermes Resumability), record
  fair synchronized 4-way comparison videos, visually QA every clip, update
  benchmarks/results/latest.json, traces, and comparison docs/charts/landing
  page, verify with pnpm check, and deploy docs. Use when asked to run,
  refresh, verify, or publish Bake Native benchmarks.
---

# Bake Native Real-Device Benchmark & Video Update Runbook

Follow this runbook end-to-end whenever refreshing Bake Native physical-device
benchmarks (`docs/content/docs/concepts/comparison.mdx`,
`benchmarks/results/latest.json`, `benchmarks/results/traces/*.trace.json`,
`docs/public/videos/bench/*`, and landing stats).

Every section is **trace-backed**: native hosts emit microsecond
`BAKE_IOS_TRACE` / `BENCH_TRACE` events converted into Perfetto / Chrome Trace
Event Format (`.trace.json`), and all reported metrics, charts, and rankings
are derived from those canonical traces (`benchmarks/trace.ts`).

---

## 1. Non-Negotiable Fairness & Quality Rules

1. **Measure first, record videos second.** Always run timed telemetry with
   `BENCH_SKIP_VIDEO=1` so screen-recording overhead never affects FPS, CPU,
   memory, or cold-start numbers. Run `pnpm bench:video` only after timed runs
   finish.
2. **100% identical conditions across all 4 arms** (`Bake Native (Octane)`,
   `Bake Native (React)`, `Nitro UI`, `React Native`):
   - Same workload, same deterministic physics/data, same native probe logic.
   - Same theme per section:
     - **Section A (20 Hz CoinList)**: Light theme (`#ffffff`) on all 4 arms.
     - **Section B (Bouncing Balls capacity)**: Dark theme (`#0b0e10`),
       identical `390×680` stage height, matched safe-area insets, top-left rate
       pill, and `48pt` `#14191d` bottom controls bar on all 4 arms.
     - **Section C (Norrow Cold Start)**: Light theme (`#ffffff`), identical
       Home Screen start before every arm (zero `< PreviousApp` breadcrumbs),
       frame-locked launch onset alignment.
     - **Section D (Norrow First Interaction, `0 / 16 / 50 / 100 / 200 ms`
       early-tap sweep + warm second tap)**: Identical tap dispatch across all 4
       arms — on iOS resolve ancestor `UITapGestureRecognizer`/`UIControl`
       directly (never call `accessibilityActivate()` on inert labels, which
       triggers a ~93 ms lazy `UIAccessibility.framework` dlopen); on Android
       dispatch real `MotionEvent` (`ACTION_DOWN` + `ACTION_UP`) to
       `window.decorView` at the target view's window center.
     - **Section E1 (20-Screen Large App `Large20`, ~2 MiB JS, 24,000 indexed
       items)**: Generated from the single deterministic generator
       `benchmarks/apps/large20/generate.ts` for all 4 arms (Bake Native Octane
       `resumable: 'interaction'`, Bake Native React default `resumable: true`,
       Nitro UI Static Hermes, React Native Fabric).
     - **Section E2 (Cold-Hermes Resumability, 14 arms)**: Cold OS processes on
       real `bake_headless` comparing monolithic vs pre-baked vs resumable idle
       vs resumable QRL (`pnpm bench:resumability`).
   - **Sustained ball capacity (Section B)** must verify both `renderedBalls`
     and `movedBalls` (interleaved round-robin binary search with 2-of-3
     majority confirmation and per-probe cooldown via
     `tests/e2e/bench/b-balls.e2e.ts`).
   - **Report every trade-off honestly** (e.g., if another framework wins a
     small single-screen metric or if an interactive target renders a richer
     subscreen on one arm, state it explicitly in the docs).
3. **Never touch a shared checkout on a remote Mac mini or Windows host.**
   Always use a fresh detached git worktree (e.g., `/private/tmp/bn-bench-run`)
   so unrelated local edits stay untouched.
4. **Never compile JS to native (no Static Hermes for Bake Native)** and never
   add view flattening or relax repo rules (`node tools/check-repo-rules.ts`,
   `node tools/check-no-objc.ts`, `node tools/check-swift-api.ts`,
   `node tools/check-legacy-names.ts`).

---

## 2. Pre-Flight Environment Check

### iOS (macOS host with wired physical iPhone)
- Confirm wired USB attachment (required for 60 fps CoreMediaIO video capture on
  iOS < 27):
  ```bash
  idevice_id -l
  xcrun devicectl list devices
  ```
  Verify `transportType` is `wired` (if `localNetwork`/Wi-Fi only, ask the user
  to plug in the USB cable before recording videos).
- Ensure `native/hermes/artifacts` resolves (including static `libhermes.a` so
  `Package.swift` omits duplicate dynamic `hermesvm.framework`).
- Whenever Rust sources changed, rebuild the Apple XCFramework and
  `bake_headless` first:
  ```bash
  ./tools/build-rust-apple.sh
  cargo build --manifest-path native/rust/Cargo.toml --release --bin bake_headless
  ```
- Confirm `DEVELOPMENT_TEAM` (your Apple Developer Team ID) is set and external reference
  workspaces (`benchmarks/.cache/nitro` / `/tmp/bench4/nitro`,
  `benchmarks/.cache/rn` / `/tmp/bench4/rn`) emit `BAKE_IOS_*` +
  `BAKE_IOS_TRACE` telemetry.

### Android (Windows/macOS host with physical Android device — e.g. Windows PC with Galaxy A18)
- Verify device is attached and keep screen awake during long sweeps:
  ```powershell
  adb devices -l
  adb shell svc power stayon usb
  adb shell settings put system screen_off_timeout 1800000
  adb shell input keyevent KEYCODE_WAKEUP
  adb shell wm dismiss-keyguard
  adb shell input keyevent KEYCODE_HOME
  ```
- Set `BENCH_ANDROID_WORKSPACE` (e.g. a dedicated local Android benchmark workspace) and
  ensure reference APKs exist under `apk-cache/` (`nitro-balls`, `nitro-norrow`,
  `nitro-large20`, `rn-ab`, `rn-norrow`, `rn-large20`).
- On Windows PowerShell 5.1, quote comma-separated CLI flags (e.g., `--only 'a,b,c,e'`)
  and use `;` instead of `&&`.

---

## 3. Step-by-Step Execution

### Step 1 — Build & Install Release Apps
- **iOS**:
  ```bash
  node benchmarks/prepare.ts
  ```
  Builds & installs all 5 Release `.app` bundles (`BakeBenchIOS`, `nitro-bench`,
  `nitro-large20`, `rn-bench`, `rn-large20`). Verify
  `otool -L benchmarks/.cache/apps/ios/BakeBenchIOS.app/BakeBenchIOS` has no
  duplicate `@rpath/hermesvm.framework` when static Hermes is present.
- **Android**:
  `benchmarks/prepare.ts` builds `:octane:assembleRelease`,
  `:react:assembleRelease`, `:norrow-octane:assembleRelease`,
  `:norrow-react:assembleRelease`, `:large20-octane:assembleRelease`, and
  `:large20-react:assembleRelease` against the current checkout with
  `benchmarks/.cache/android-benchmark.init.gradle`.

### Step 2 — Run Timed Measurements (`BENCH_SKIP_VIDEO=1`)
Run each platform cleanly without video recording overhead:
- **iOS (runs A, B, C, D, E1 on iPhone + auto-refreshes E2 cold-Hermes resumability when `bake_headless` is built)**:
  ```bash
  BENCH_SKIP_VIDEO=1 pnpm bench:run --target ios
  ```
- **Android (runs A, B, C, D, E1 on Galaxy A18)**:
  ```powershell
  $env:BENCH_SKIP_VIDEO = '1'; pnpm bench:run --target android
  ```
- **Standalone E2 Resumability refresh** (if needed separately):
  ```bash
  pnpm bench:resumability --runs 15
  ```
Confirm all sections (`A` CoinList 20 Hz, `B` Bouncing Balls with
`renderedBalls == movedBalls == count`, `C` Norrow Cold Start, `D` First
Interaction 4-way, `E1` 20-Screen Large App 4-way, `E2` 14-arm Resumability)
pass and write canonical `.trace.json` files into `benchmarks/results/traces/`.

### Step 3 — Record Fair Synchronized Videos (After Measurements)
Only after Step 2 measurements are locked in:
- **iOS (wired USB required)**:
  ```bash
  pnpm bench:video --target ios --only a,b,c,e
  ```
- **Android**:
  ```powershell
  pnpm bench:video --target android --only 'a,b,c,e'
  ```
`benchmarks/video/capture.ts` returns the device to the Home Screen before every
arm, records raw clips, composes ranked `#1 -> #4` 1920×1080 MP4 + JPG posters
into `docs/public/videos/bench/`, and updates video metadata in `latest.json`.

Generate the published videos, posters, chart data and comparison page only
through the benchmark commands. Never hand-edit clips, offsets, captions,
measured values or generated files. The compositor aligns each launch from
the recording, blurs the Home Screen lead-in, then adds timing labels from
the measured rows. If QA fails, fix the input or pipeline and regenerate.

For Large20 alone use `pnpm bench:video --target ios --only e` or
`pnpm bench:video --target android --only e`. Section E records E1 only.
Use a clean Home Screen without personal widgets, badges or notifications.
Use the same four Large20 builds as the timed runs. Each native probe taps
Increment at first content (+0 ms) and performs its warm second tap. Do not
add manual taps. Check `devices[deviceKey].E.video` and the comparison page
after rendering. Measuring E1 again clears the previous recording reference.

### Step 4 — Mandatory Visual QA of Every Video
Do **not** rely on posters alone. For every recorded MP4 (`a-coinlist-*`,
`b-balls-*`, `c-coldstart-*`, `e-large20-*`), extract a 4×2 contact sheet and inspect both the
poster and contact sheet directly:
```bash
ffmpeg -y -v error -i docs/public/videos/bench/<slug>.mp4 \
  -vf "fps=1.2,scale=480:-1,tile=4x2" -frames:v 1 /tmp/qa-<slug>.jpg
```
Verify every single frame:
- **Section A**: Identical Light theme (`#ffffff`), smooth scrolling across all
  4 arms, zero blank/white recycled rows, zero app exits or Recents flashes.
- **Section B**: Identical Dark theme (`#0b0e10`), matched stage height and
  safe-area insets across all 4 arms, crisp controls bar, balls visibly moving.
- **Section C**: All 4 arms start on the **identical** Home Screen (zero
  `< PreviousApp` breadcrumbs), launch in frame-locked unison, crisp `"Norrow"`
  header + icons + unclipped `"Warm layers, made to last."` + photos.
- **Section E1**: Start all four takes on the same Home Screen, align at
  launch and play at 0.5×. Check the catalog (six samples, visible rows
  vary with spacing), Increment button
  and counter advancing to 1 and then 2. Inspect the transition frame by
  frame because a contact sheet can miss the first increment. Verify order
  against `rankFirstInteraction` and both timing labels against the separate
  E1 measurements. Never use recorded frames as timing samples.
  Check the opening frames for private content before sharing.
If any clip has a visual defect, fix the root cause and re-record that section.

### Step 5 — Merge Results & Render All Docs + Traces
When iOS and Android run on separate machines, merge both device entries
(`devices.iphone12`, `devices.galaxyA18`), their `.trace.json` files into
`benchmarks/results/traces/`, and updated video manifests into
`benchmarks/results/latest.json`, then regenerate all derived artifacts:
```bash
node benchmarks/render-results.ts
node benchmarks/render-results.ts --selftest
node benchmarks/render-results.ts --check
```
This updates:
- `benchmarks/results/README.md`
- `docs/content/docs/concepts/comparison.mdx`
- `docs/public/benchmarks/measurements.json`
- `docs/public/benchmarks/ranking.ts`
- `docs/public/benchmarks/large20.ts` (the shared synthetic app generator)
- `docs/public/benchmarks/traces/*.trace.json` and `index.json`
- `docs/src/data/benchmarks.json`

Keep the comparison page focused on three questions after every refresh.

1. **First Frame** uses E1 `firstContentMs` from cold launch to visible content.
2. **Time to First Interaction** uses E1 `firstSuccessfulInteractionMs` from the same launch
   until the counter visibly changes after a tap at first content (+0 ms). Show `firstTapLatencyMs` separately.
   Use the measured median for each field. Never subtract medians or substitute JS readiness.
3. **Frame Drops** use A `drops25` and, where measured, `drops16` during the
   eight-second scroll. Label timer or callback gaps and keep them separate
   from E1. These probes cannot count missed display frames directly.

Show Galaxy A18 first wherever available. Keep device tabs independent so switching a phone leaves earlier sections in place.
Group equal median gap counts into one row per threshold with a shared rank.
Keep every available recording inline directly
under its metric and scenario. Never put demos or results in disclosure panels.
Pair E1 with its two-milestone replay, A with shared-scale gap bars, B with
sustained ball counts and C with a first-frame replay. Show each chart above
its video. Never invent stall timestamps or tap times for C. Verify each device's video source and poster. Keep missing
recordings explicit and never substitute another phone's footage.

Scrub to both labeled milestones and check all four counters share one clock.
Show scroll gaps as counts because the traces lack individual stall timestamps.
Disclose the synthetic workload and loading strategies. Check the seed, index
size, visible sample and Increment action against the generator. Keep tap latency
in the full results. Link to the separate headless bytecode chart and raw data.
E2 file sizes cannot establish disk reads or speedups. The cumulative
`loadedChunksBytes` already includes `bootHbcBytes`.

The docs landing page (`docs/src/pages/(home)/index.tsx`, `launch-replay.tsx`,
`norrow-demos.tsx`, and `agent-loop-showcase.tsx`) automatically derives all
cards, rankings, device labels, dates, and launch-replay timings from
`docs/src/data/benchmarks.json` via `docs/src/lib/landing-benchmarks.ts` — no
manual landing-page edits are required after `render-results.ts` runs.

**Nitro UI appears only on the comparison page.** `landing-benchmarks-core.ts`
drops `nitro-ui` rows (`COMPARISON_ONLY_IDS`) before it builds the landing cards,
Norrow demo captions and launch replay, and `render-results.ts --selftest`
fails if any landing output names Nitro. The Norrow startup demos on the landing
page and docs introduction play the BakeNative vs Expo cuts
(`docs/public/videos/norrow-iphone12-*-bakenative-expo.mp4`). Keep Nitro UI
results, names and clips in `comparison.mdx`, its charts and
`docs/public/videos/bench/*`.

Use `pnpm bench:trace-diff <before.trace.json> <after.trace.json>` to compare
phase-by-phase regressions or speedups across commits.

### Step 6 — Verify, Commit, Push & Deploy
1. Run `pnpm check` (plus `vitest run benchmarks/trace.test.ts benchmarks/android-arms.test.ts benchmarks/video/capture.test.ts`)
   and fix everything reported.
2. Restore transient studio sample artifacts regenerated by `docs:build` before
   committing:
   ```bash
   git restore --worktree -- docs/public/studio/samples/manifest.json docs/public/studio/samples/norrow/frame.baked
   ```
3. Stage **only** benchmark/engine/docs/trace files (never stage unrelated local
   working-tree edits), commit cleanly on `main`, and push.
4. Deploy docs site to `bake-native.com`:
   ```bash
   pnpm --filter @bake-native/docs run deploy
   git restore --worktree -- docs/public/studio/samples/manifest.json docs/public/studio/samples/norrow/frame.baked
   ```
5. Verify live endpoints return `200 OK` and match local artifacts:
   - `https://bake-native.com/docs/concepts/comparison`
   - `https://bake-native.com/benchmarks/measurements.json`
   - `https://bake-native.com/benchmarks/traces/index.json`
   - `https://bake-native.com/videos/bench/<slug>.mp4`
