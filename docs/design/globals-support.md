# Global API Support Matrix (RN vs BakeNative)

> **TL;DR** `pnpm globals:audit` probes live BakeNative Hermes against the saved RN 0.88.1 snapshot (`--refresh-rn` re-probes RN on iOS). It separates Hermes built-ins (65) from BakeNative JSI/JS partial implementations (42) across RN 120 vs BakeNative 107 standard globals.

Status: Accepted · Owner: gronxb · Date: 2026-12-17 · Type: reference

## Problem

React Native and BakeNative both run on Hermes, yet their `globalThis` surfaces expose different Web and JS APIs.
Presence on `globalThis` also hides whether an API is a Hermes built-in or a partial BakeNative JSI/JS implementation.
We need a mechanical script that tracks provenance, partial-spec limits, and fillable gaps in sync.

## Decision

We run `node tools/globals-audit.ts` (`pnpm globals:audit`) to probe Hermes and regenerate three synced outputs.
Full arrays and per-API `implementations` caveats live in [support-list.json](../../tools/globals-audit/support-list.json) and [SUPPORT-LIST.md](../../tools/globals-audit/SUPPORT-LIST.md).

### Standard Global Comparison (Framework Internals Excluded)

| Domain | RN 0.88.1 | BakeNative (Origin) | Only in RN (Gap) | Only in BakeNative |
| --- | --- | --- | --- | --- |
| ECMAScript (262/402) | 59 | 60 (Hermes; Intl partial) | — | `Float16Array` |
| Timers & Scheduling | 11 | 9 (1 Hermes, 6 JSI, 2 JS) | `clearImmediate`, `setImmediate` | — |
| Encoding & URL | 6 | 6 (4 Hermes, 2 JSI) | — | — |
| Network & Files | 12 | 11 (2 JSI, 1 JSI+JS, 8 JS) | `XMLHttpRequest` | — |
| Error, Crypto & Worker | 0 | 4 (3 JSI, 1 JSI+JS) | — | `DOMException`, `Worker`, `crypto`, `structuredClone` |
| Events | 3 | 3 (3 JS) | — | — |
| Console & Performance | 13 | 8 (2 JSI+JS, 6 JS) | `EventCounts`, `PerformanceEventTiming`, `PerformanceLongTaskTiming`, `PerformanceResourceTiming`, `TaskAttributionTiming` | — |
| Dialogs, Viewport & Style | 1 | 6 (6 JS) | — | `CloseWatcher`, `confirm`, `getComputedStyle`, `prompt`, `visualViewport` |
| Global Aliases & Env | 4 | 0 | `navigator`, `process`, `self`, `window` | — |
| DOM & Geometry | 11 | 0 | `CharacterData`, `DOMRect`, `DOMRectList`, `DOMRectReadOnly`, `Document`, +6 | — |

BakeNative separates 65 Hermes built-ins from 42 custom implementations (13 `bake-jsi`, 4 `bake-jsi+js`, 25 `bake-js`), all marked `partial` spec coverage (32 total incl. `Intl`).
Counts exclude 2 `canvas-only` globals (`navigator`, `self`), kept under `canvasOnly` and flagged as drifts.

### Key Global Object Member Differences

| Object | RN 0.88.1 | BakeNative | Only in RN (Gap) | Only in BakeNative |
| --- | --- | --- | --- | --- |
| `console` | 17 | 18 | `createTask`, `timeStamp` | `clear`, `dir`, `timeLog` |
| `performance` | 11 | 13 | `eventCounts`, `memory` | `clearResourceTimings`, `onresourcetimingbufferfull`, `setResourceTimingBufferSize`, `toJSON` |
| `Intl` | 4 | 4 | — | — |
| `crypto` | 0 | 2 | — | `getRandomValues`, `randomUUID` |

Detected runtime-to-spec drifts (2): `navigator` (unsupported-global-leaked-at-runtime), `self` (unsupported-global-leaked-at-runtime).
Across standard Web APIs, 38 match, 23 exist only in RN, and 9 exist only in BakeNative (0 globals, 0 members planned).

Follow these steps to fill items one by one:

1. Track items in [decisions.json](../../tools/globals-audit/decisions.json) (`--no-probe` for decisions-only edits) and record provider/spec caveats in [implementations.ts](../../tools/globals-audit/implementations.ts).
2. Implement the API in `native/jsi/bake_jsi.cpp` or `packages/core/src/`, register it in `packages/core/src/native-support.json`, and run `pnpm support-list`.
3. After C++ JSI edits, rebuild `bake_gpui_check` (`cargo build --manifest-path native/rust/Cargo.toml --release -p bake-host-gpui --bin bake_gpui_check`), then run `pnpm globals:audit` (or `-- --verify` to refresh `Seen` dates).
4. When React Native upgrades, refresh the baseline on iOS Simulator with `pnpm globals:audit -- --refresh-rn --rn-root RN_DIR --rn-app BUNDLE_ID`.

## Expected result

| # | Check | How | Expect | Seen |
| --- | --- | --- | --- | --- |
| E1 | JSON, checklist, and this doc match current snapshots | `node tools/globals-audit.ts --check` | exit 0, prints `up to date` | ✅ 2026-12-17 |
| E2 | Classification, provenance, drift, and formatter unit tests pass | `pnpm exec vitest run tools/globals-audit.test.ts` | 10 passed, 0 failed | ✅ 2026-12-17 |
| E3 | Offline JSON stdout has `rn`, `bakeNative.webStandardByProvider`, and `implementations` | `node tools/globals-audit.ts --no-probe --stdout` | valid JSON with rn.webStandard (61), bakeNative.webStandard (47), and 43 implementation entries | ✅ 2026-12-17 |
| E4 | This page passes the one-page doc gate | `node tools/doc-page.ts docs/design/globals-support.md` | exit 0, prints `passes` | ✅ 2026-12-17 |
| E5 | Live BakeNative Hermes probe succeeds end-to-end | `node tools/globals-audit.ts --stdout` | exit 0, valid JSON with live bakeNative.webStandard (47) and hermesVersion | ✅ 2026-12-17 |
| E6 | Strict drift check flags real runtime-to-spec mismatches | `node tools/globals-audit.ts --no-probe --stdout --strict-drift` | exit 1, reports 2 drift(s) | ✅ 2026-12-17 |

## Not doing

- Listing all 163 RN and 153 BakeNative keys or full spec caveats inline: keep them in [support-list.json](../../tools/globals-audit/support-list.json) and [SUPPORT-LIST.md](../../tools/globals-audit/SUPPORT-LIST.md).
- Treating custom JSI/JS globals as `full` spec conformance without proof: custom implementations default to `partial` until verified.

## Risks

| Risk | Signal | Response |
| --- | --- | --- |
| Custom JSI/JS global added without spec caveats | `custom-global-missing-spec-metadata` drift (`--strict-drift` exits 1) | Add `provider`, `specCoverage`, `sources`, and `specNotes` in `implementations.ts` |
| New global lands without updating `decisions.json` | `checklist.unclassifiedGlobals` / `checklist.unclassifiedMembers` non-empty (`summary.webUnclassified > 0`) or `planned-already-live` drift | Update `decisions.json` and re-run `pnpm globals:audit` |
| Runtime and `native-support.json` drift apart | Drifts > 0 (`--strict-drift` exits 1) | Implement missing runtime binding or update `native-support.json` |
