# Resolve paint and text once in the Rust core

> **TL;DR** Hosts do not decide semantics. Rust resolves five commands on shared nodes, so a CSS fix can touch zero host files and direct animation adds no layout or command work.

Status: Proposed · Owner: BakeNative maintainers · Date: 2026-12-20 · Type: decision

## Problem

Duplicated CSS and text rules multiply compatibility work.
At `f01f2bc65`, 18 of 60 production host fixes crossed host families.
Eight of those 18 fixes (listed below) are shared-core candidates.

The [report-only tool](../../tools/host-coupling.ts) counts all host paths in fix commits, including tests and ABI files.
Its multi-host share is 18/63 (28.57%) on that baseline and 18/80 (22.50%) at `ae6821fde`.

## Decision

### One document and shared node handles

Rust owns one `Doc`. JS, core and hosts use pointers or handles to the same nodes.
Store derived commands on each node or key them by node identity.

Recompute in place only where the 14-bit dirty mask signals a relevant change, including documented inherited dependencies.
Traversal alone never triggers derivation.
Keep direct `ViewRef` transform and opacity overrides separate to bypass layout and command recomputation.

### Which decisions leave the hosts

These examples identify logic to retire from `ae6821fde`. Estimates include mobile Rust adapters and exclude new shared code.
The five groups total roughly 3,855 gross host lines (±50%).

| Core command and scope | UIKit | Android | GPUI | Candidate fixes | Gross lines |
|---|---|---|---|---|---:|
| `box` frames and image fit | `BakeImageLayout.swift:118` | `computeObjectFitDrawnSize` | `compute_object_fit_box` | `335bc74ea` | 626 |
| `decoration` fills, borders and gradients | `bakeGradientPoints` | `computeLinearGradientEndpoints` | `visit_node` background selection | `171b160af` | 773 |
| `effect` transforms, opacity and shadows | `clampedViewOpacity` | `clampOpacity` | `resolve_opacity_group` | `f14d6af2f`, `03c1e970e`, `89b7b026d` | 656 |
| `clip` radii and overflow | `bakeClampedRadius` | `computeClampedRadii` | `clamp_css_radii` | `89d5d2dc7` | 372 |
| `text-run` wrapping, baselines and truncation | `blinkFirstLineBaseline` | `chromiumBaseline` | `wrap_opportunities` | `c3df1a9a3`, `72c78e084` | 1,428 |

Hosts apply commands through `NativeHostConfig` and own only OS bindings, including drawing, glyph measurement, IME, media and windows.
Document the OS constraint behind each host-only fix.

Keep native views for `ScrollView`, `List`, `TextInput`, `Switch`, `Slider`, `ActivityIndicator`, `Modal`, `WebView`, `Custom`, every accessibility node and every `ViewRef` target.
GPUI retains corresponding host slots. Only non-interactive `View` nodes may flatten, preserving stacking, clipping, coordinates and hit regions.

### No added hops

The [source inventory](host-semantics-core.hops.json) counts directional language crossings per operation in iOS/Android/GPUI order.
All listed paths have zero thread hops. Zero-hop direct writes also bypass reconciliation.

| Operation | `origin/main` (`f01f2bc65`) | `ae6821fde` | Scope |
|---|---|---|---|
| `ViewRef` transform and opacity | 3/3/2 and 5/7/4 | 3/3/2 and 3/3/2 | Through host apply. Main opacity needs a commit after its 2/2/2 setter |
| Prop commit | 5/7/4 | 5/5/4 | One radius change, Android JNI calls 3 → 1 |
| Layout apply | 1/1/0 | 1/1/0 | One changed frame |
| Text measure | 1/1/0 | 1/1/0 | One miss, branch hits cost 0/0/0 |
| Scroll and list recycling | 1/1/0 | 1/1/0 | Per offset or slot report, add 2/3/2 per bind event |
| Event dispatch | 2/3/2 | 2/3/2 | Targeted scalar event through JS entry |

For identical workloads and endpoints, cap crossings, thread hops, copies and steady-state allocations at the lower of both baselines.
Measure unknown allocations before approval.

The branch adds 165 copied bytes for the Android radius change and 25 for the frame update.
Each text miss copies an extra N-byte key. Fewer calls cannot offset those gaps.

Generate ABI declarations, JNI lookups, argument packing, registration, setters and adapters from the host contract.
Generated bindings compile to static typed accessors and setters over the shared node layout.
Allow zero wrappers, dynamic dispatch, boxing, string keys, extra marshalling or extra JNI calls per commit.

Keep hot paths handwritten in raw C/FFI.
Diff optimized disassembly and JNI call counts against both baselines.

Run [A1–A7](native-host-reconciler-plan.md) against main on matched builds and devices (median and p95, ≥5 runs).
Compare CoinList and Bouncing Balls frame times at p95/p99.
Fix or revert any >3% regression or budget breach.

### Proposed oracle laws

These `@tanstack/oracles` laws await maintainer approval.

| For every | Required observation | Calibration to reject |
|---|---|---|
| Commit after any write history | All live nodes match an independent rebuild from inputs, including command presence, order and fields | Stale inherited color after reparenting |
| Write and commit | Only relevant signals or documented inheritance permit derivation | Redundant sibling recompute, forged sibling signal or missing visual dirty bit |
| Direct `ViewRef` write sequence | Last override applies with zero added layouts and derivations across the document through commit and an idle commit | Dropped write or delayed rebuild |

Benchmark `command_recomputes` per write by node and kind, counting discarded derivations and raw field patches separately.
Replay without overrides to isolate direct cost.

## Alternatives

| Option | Why reject it |
|---|---|
| Reconcile and diff a shadow tree or DisplayList | A second tree duplicates state and adds a pass between mutation and host apply |
| Render everything with Blitz or Clay | Replacing native controls and recycling would require rebuilding accessibility and input integration |

## Expected result

| # | Check | How | Expect | Seen |
|---|---|---|---|---|
| E1 | Pure CSS fix after migration | `node tools/host-coupling.ts --base HEAD~1 --files` on an isolated fix commit | 0 production host files | ⏳ migration pending |
| E2 | Command correctness and work | Replay the [three laws](#proposed-oracle-laws) with a real `Doc` after approval | 0 mismatches, 0 unrelated recomputes, 0 direct layouts or recomputes, every calibration rejected | ⏳ counters pending |
| E3 | Dirty mask | `git grep -c 'const DIRTY_.*: u16 = 1 <<' ae6821fde -- native/rust/crates/bake-core/src/node.rs` | 14 flag definitions | ✅ 2026-12-20 |
| E4 | Android prop JNI calls in inventory | `node -p "Object.values(require('./docs/design/host-semantics-core.hops.json').paths.prop_commit.android).map(x=>x.crossings.filter(c=>c.includes('JNI')).length)"` | `[ 3, 1 ]` | ✅ 2026-12-20 |
| E5 | Coupling baseline | `node tools/host-coupling.ts --ref f01f2bc65` and `node tools/host-coupling.ts --ref ae6821fde` | 45 single, 18 multi → 62 single, 18 multi | ✅ 2026-12-20 |
| E6 | Existing direct-write assertions | [Mock host test](../../native/rust/crates/bake-core/tests/native_host_oracles.rs#L195-L234) | Asserts both direct calls, unchanged layout count through commit and no overwrite | ✅ 2026-12-20 source inspection |
| E7 | Release gate | [A1–A7 methods](native-host-reconciler-plan.md) plus [per-path budgets](#no-added-hops) | ≤3% regression including both frame percentiles, Android steady-state 0 B/commit, 0 extra JNI calls, 0 layouts per direct animation frame | ⏳ matched runs required |

## Not doing

- Keep the fail-closed support list unchanged. Full self-rendering remains out of scope.
- Reconsider Stylo only with matched `-O3` binary growth ≤3%, adapter ≤2,000 lines, 100% WPT and ≥98% Chromium differential agreement.

## Risks

| Risk | Signal | Response |
|---|---|---|
| Flattening loses native identity | A focused control loses input or a recycled cell receives another target’s write | Retain the host target and test focus and reuse |
| Allocation tests miss platform work | The batch decoder reports zero while the full commit allocates | Trace the whole warmed commit, including JNI strings and view updates |
