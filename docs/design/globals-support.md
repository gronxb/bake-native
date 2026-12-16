# Global API Support Matrix (RN vs BakeNative)

> **TL;DR** `pnpm globals:audit` probes live BakeNative Hermes against the saved RN 0.88.1 snapshot (`--refresh-rn` re-probes RN on iOS). It strips internals and regenerates JSON, checklist, and this matrix: RN 120 vs BakeNative 95 standard globals (13 globals, 19 members planned).

Status: Accepted · Owner: gronxb · Date: 2026-12-16 · Type: reference

## Problem

React Native and BakeNative both run on Hermes, yet their `globalThis` surfaces expose different Web and JS APIs.
Hand-maintained comparison tables drift from the real runtime and `packages/core/src/native-support.json`.
We need a mechanical script that strips framework internals and keeps a fillable support list in sync.

## Decision

We run `node tools/globals-audit.ts` (`pnpm globals:audit`) to probe Hermes and regenerate three synced outputs.
Full machine-readable arrays live in [support-list.json](../../tools/globals-audit/support-list.json) and the standard checklist lives in [SUPPORT-LIST.md](../../tools/globals-audit/SUPPORT-LIST.md).

### Standard Global Comparison (Framework Internals Excluded)

| Domain | RN 0.88.1 | BakeNative | Only in RN (Gap) | Only in BakeNative |
| --- | --- | --- | --- | --- |
| ECMAScript (262/402) | 59 | 60 | — | `Float16Array` |
| Timers & Scheduling | 11 | 7 | `cancelIdleCallback`, `clearImmediate`, `requestIdleCallback`, `setImmediate` | — |
| Encoding & URL | 6 | 6 | — | — |
| Network & Files | 12 | 11 | `XMLHttpRequest` | — |
| Error, Crypto & Worker | 0 | 3 | — | `DOMException`, `Worker`, `crypto` |
| Events | 3 | 0 | `CustomEvent`, `Event`, `EventTarget` | — |
| Console & Performance | 13 | 2 | `EventCounts`, `Performance`, `PerformanceEntry`, `PerformanceEventTiming`, `PerformanceLongTaskTiming`, +6 | — |
| Dialogs, Viewport & Style | 1 | 6 | — | `CloseWatcher`, `confirm`, `getComputedStyle`, `prompt`, `visualViewport` |
| Global Aliases & Env | 4 | 0 | `navigator`, `process`, `self`, `window` | — |
| DOM & Geometry | 11 | 0 | `CharacterData`, `DOMRect`, `DOMRectList`, `DOMRectReadOnly`, `Document`, +6 | — |

BakeNative counts exclude 2 `canvas-only` (`__BAKE_CANVAS__`) globals (`navigator`, `self`); they live under `bakeNative.webStandardByLayer.canvasOnly` and appear in drifts.

### Key Global Object Member Differences

| Object | RN 0.88.1 | BakeNative | Only in RN (Gap) | Only in BakeNative |
| --- | --- | --- | --- | --- |
| `console` | 17 | 4 | `assert`, `count`, `countReset`, `createTask`, `debug`, +8 | — |
| `performance` | 11 | 1 | `clearMarks`, `clearMeasures`, `eventCounts`, `getEntries`, `getEntriesByName`, +5 | — |
| `Intl` | 4 | 4 | — | — |
| `crypto` | 0 | 2 | — | `getRandomValues`, `randomUUID` |

Detected runtime-to-spec drifts (4): `console.debug` (declared-console-missing-at-runtime), `Float16Array` (ecmascript-classified-as-internal), `navigator` (unsupported-global-leaked-at-runtime), `self` (unsupported-global-leaked-at-runtime).
Across standard Web APIs, 27 match, 34 exist only in RN, and 8 exist only in BakeNative.

Follow these steps to fill items one by one:

1. Track items as `planned`, `supported`, or `wontfix` in [decisions.json](../../tools/globals-audit/decisions.json) (use `--no-probe` for decisions-only edits).
2. Implement the API in `native/jsi/bake_jsi.cpp` or `packages/core/src/`, register it in `packages/core/src/native-support.json`, and run `pnpm support-list`.
3. After C++ JSI edits, rebuild `bake_gpui_check` (`cargo build --manifest-path native/rust/Cargo.toml --release -p bake-host-gpui --bin bake_gpui_check`), then run `pnpm globals:audit`.
4. When React Native upgrades, refresh the baseline on iOS Simulator with `pnpm globals:audit -- --refresh-rn --rn-root RN_DIR --rn-app BUNDLE_ID`.

## Expected result

| # | Check | How | Expect | Seen |
| --- | --- | --- | --- | --- |
| E1 | JSON, checklist, and this doc match current snapshots | `node tools/globals-audit.ts --check` | exit 0, prints `up to date` | ✅ 2026-12-16 |
| E2 | Classification, diff, drift, and formatter unit tests pass | `pnpm exec vitest run tools/globals-audit.test.ts` | 8 passed, 0 failed | ✅ 2026-12-16 |
| E3 | Offline JSON stdout has clean `rn` and `bakeNative` lists | `node tools/globals-audit.ts --no-probe --stdout` | valid JSON with rn.webStandard (61) and bakeNative.webStandard (35) | ✅ 2026-12-16 |
| E4 | This page passes the one-page doc gate | `node tools/doc-page.ts docs/design/globals-support.md` | exit 0, prints `passes` | ✅ 2026-12-16 |
| E5 | Live BakeNative Hermes probe succeeds end-to-end | `node tools/globals-audit.ts --stdout` | exit 0, valid JSON with live bakeNative.webStandard (35) and hermesVersion | ✅ 2026-12-16 |
| E6 | Strict drift check flags real runtime-to-spec mismatches | `node tools/globals-audit.ts --no-probe --stdout --strict-drift` | exit 1, reports 4 drift(s) | ✅ 2026-12-16 |

## Not doing

- Listing all 163 RN and 140 BakeNative keys inline: keep full inventories in [support-list.json](../../tools/globals-audit/support-list.json) and the standard checklist in [SUPPORT-LIST.md](../../tools/globals-audit/SUPPORT-LIST.md).
- Mixing RN/Metro (`RN$*`, `__fb*`) or BakeNative (`__bn*`, `__bake*`) internals into standard counts: keep them isolated under JSON `excluded`.

## Risks

| Risk | Signal | Response |
| --- | --- | --- |
| RN baseline falls behind newer releases | `rn.version` lags target RN release | Re-capture on iOS Simulator with `--refresh-rn` and commit snapshots |
| New global lands without updating `decisions.json` | `checklist.unclassifiedGlobals` / `checklist.unclassifiedMembers` non-empty (`summary.webUnclassified > 0`) or `planned-already-live` drift | Update `decisions.json` and re-run `pnpm globals:audit` |
| Runtime and `native-support.json` drift apart | Drifts > 0 (`--strict-drift` exits 1) | Implement missing runtime binding or update `native-support.json` |
