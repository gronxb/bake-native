---
name: project-goals
description: >-
  How BakeNative measures success, for the whole project and for each
  subsystem, with the command or recorded result for each goal and the
  current baseline. Use when judging whether a change helps or hurts, when
  setting acceptance criteria, or when reporting results. Pair with
  design-principles and empirical-research.
---

# Project goals

A goal counts only when its command or recorded result shows it. Baselines below are what the repository records today; re-measure before comparing, and say "baseline: not recorded" when nothing is recorded.

## Whole project

BakeNative runs one React or Octane app on web, iOS, Android, macOS and Windows, draws its first screen before Hermes boots, and never fails silently.

| Goal | Measure | Baseline |
|---|---|---|
| Fast cold start on real devices | `benchmarks/results/latest.json` `indexedStartup` (iPhone 12, 6-take median, headline readable); README | Greenfield 302 ms, Brownfield 300 ms (Nitro UI 776.5 / 817 ms, Expo 1,045 / 1,035 ms), `latest.json` updated 2026-12-15 |
| First content on device, Norrow | `BENCH_SKIP_VIDEO=1 pnpm bench:run --target ios\|android`, section C | iPhone 12: Octane 77.51 ms, React 78.98 ms (Nitro UI 82.73, RN 143.81). Galaxy A18: Octane 191 ms, React 195 ms (Nitro UI 215, RN 410) |
| Large app (20 screens) first content | same run, section E1 | iPhone 12: Octane 58.13 ms, React 58.09 ms (Nitro UI 103.76, RN 140.37). Galaxy A18: Octane 182.36 ms, React 186.75 ms |
| Early taps are never lost | same run, sections D and E1 `earlyTapSuccessRate` | 100% for both renderers on both devices |
| Same look and behavior on five platforms | parity5 (`tests/e2e/parity5/README.md`), `pnpm e2e:<platform>` for each of the five | Recorded per platform in `docs/design/five-platform-parity-plan.md` dashboard (e.g. macOS 357/385, 92.7%, at iteration 69); current main: not recorded |
| Unsupported code fails the build | `pnpm check` fail-closed stage, `tests/fail-closed/` | baseline: not recorded as a count |

Benchmark runs follow `.agents/skills/benchmark/SKILL.md`: timed runs before videos, identical conditions for all arms, fresh worktree.

## Subsystems

| Subsystem | Goal | Measure | Baseline |
|---|---|---|---|
| First screen / adoption | Baked frame reused, nothing moves | adoption report: `viewsCreatedOnAdopt`, `first_commit_shift`; `tests/e2e/first-screen/shift.e2e.ts`; `tests/e2e/first-frame/` | `viewsCreatedOnAdopt = 0` (section C notes, desktop checks); `first_commit_shift = 0` px is the contract. Tap-to-first-frame: iOS simulator only, Android and macOS pending |
| Desktop hosts | Baked first screen on macOS and Windows | `latest.json` `desktop` | macOS and Windows: `bakedLoaded=true`, `viewsBeforeHermes=108`, `viewsCreatedOnAdopt=0` |
| Resumability | Small boot bundle, fast JS ready | `pnpm bench:resumability --runs 15` (E2, `bake_headless`) | 20-screen Octane monolithic jsReady 39.70 ms vs resumable-idle 3.55 ms; boot 1934.3 KiB vs 6.5 KiB (`benchmarks/results/README.md`) |
| Runtime hops and allocations | No added hops, copies or allocations | A1–A7 vs `main`, `docs/design/host-semantics-core.hops.json` | ≤3% regression; Android 0 B per commit (A5); stripped binaries macOS 15.67 MB, iOS Hermes 18.45 MB (A7, `docs/design/native-host-reconciler-plan.md`) |
| Scroll and animation | 60 Hz, no long frames | sections A and B | iPhone 12 CoinList 20 Hz: Octane p95 17.63 ms, 0 drops >25 ms. Sustained balls: see `benchmarks/results/README.md` section B |
| Standards conformance | WPT and web suites pass, no stale xfail | `pnpm conformance:hermes` (live Hermes WPT and web standards), `pnpm conformance:css-diff` (bake-css vs Chromium) | `tests/conformance/xfail.json`: 8 entries; `tests/conformance/css/chromium-xfail.json`: 0 entries; `tests/conformance/css/{xfail,layout-xfail,upstream-xfail}.json`: 0 entries |
| Oracles | Laws hold, zero gaps | `pnpm oracles` | baseline: not recorded on current main |
| Renderers and packages | Boundaries hold, packed apps build | `node tools/check-deps.ts`, `pnpm check` | enforced by checks |
| Repository health | `pnpm check` green, files small | `pnpm check`, `pnpm check:quick` | 800-line cap with shrink-only ratchet (`tools/file-size-ratchet.json`) |

When a change trades one goal for another, report both numbers and name the principle that decides.
