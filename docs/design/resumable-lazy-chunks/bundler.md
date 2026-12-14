# Lazy chunk bundler: splitting, resumable shell, routes, Octane QRL

> **TL;DR** `bake build` splits native bundles into `app.hbc` plus content-hashed `chunks/*.hbc`, and by default moves the app into `chunks/app-main-<hash8>.hbc` behind a small shell. Octane screens the extractor can prove safe get one QRL chunk that answers taps without loading the app.

Status: Done · Owner: gronxb · Date: 2026-12-12 · Type: reference

## Problem

One `app.hbc` makes Hermes evaluate every screen and every `import()` target before the first tap. Splitting must stay invisible to app code and must not change a single-chunk app. Part of [Resumable boot shell and lazy chunks](../resumable-lazy-chunks.md).

## Decision

**Lazy chunks** (`packages/cli/src/build-bundle.ts`, `native-chunks.ts` `splitNativeChunks`, `build.ts`):

| Case | Output |
|---|---|
| Non-HMR native build | Rolldown CommonJS splitting: `entryFileNames: 'app.js'`, `chunkFileNames: 'chunks/[name]-[hash].js'` |
| One chunk, `resumable: false` | a single `app.hbc`, no `chunks/` directory (unchanged from before) |
| Several chunks | `app.js` gets the 504 B `__bnChunk` sync loader and a logical-ID map; relative `require(...)` become logical IDs ([OTA](ota.md)); each chunk is compiled by `hermesc`; `manifest.json` lists SHA-256s in `files` and `.hbc` paths in `chunks`; `res.artifacts` gains `chunks` |

**Phase 1 shell** (`resumable: true | 'interaction'`, React and Octane, needs a baked frame):

- The entry moves to `chunks/app-main-<hash8>.hbc`; `app.hbc` is a 2.5–6.5 KiB stub.
- If `__bn.hasBakedTree()` is true the stub stays dormant; otherwise, or while baking, it wakes at once.
- The first event wakes `app-main` synchronously and forwards that event in the same turn. `resize`, `visualviewport` and visibility events do not wake it.
- Frame wake (`resumable: true`, the default): `setTimeout(wake, 1)` after boot, cleared by an earlier tap. Not 0 ms: hosts drain zero-delay timers with the boot script's own work before the first commit. Mount `useEffect`s and animations run without a tap, and `React.lazy` + `<Suspense>` still split. `'interaction'` sets no timer, and the build fails when a baked screen has no node with a user-input handler (`interaction-wake.ts`), since nothing could wake it.

**Route splitting** (`lazyRouteScreensPlugin`, native builds):

- A relative static import used only as `route(path, { component: Screen })` becomes `chunks/<Screen>-<hash8>.hbc`; `route(path, { lazy: () => import(...) })` splits too.
- The loader is lowered to a synchronous `require` through `__bn.evalChunk`: no `<Suspense>` flash, and it works for Frame-0 baking and `setScreenGroup` navigation.
- A Rolldown `vendor` group isolates `react`, `react-dom`, `react-reconciler`, `scheduler`, `octane` and the repo's `packages/{react,octane,core}` into `chunks/vendor-<hash8>.hbc`. It forms in React resumable builds always, else when 2+ chunks share it.
- Unvisited screens are never read or evaluated; editing one screen leaves `vendor`, `app-main` and sibling screens unchanged.

**Phase 2 Octane QRL** (`packages/compiler/src/resumable/`, Octane only, single-screen and `createRouter` apps):

| Step | Rule |
|---|---|
| Eligible screen | exactly one component; body is `useState` with a literal initial value, local function constants, and `return universalValue(plan, …)`; the plan walks 1:1 with the `previewCommit` DFS tree and has an event binding |
| Output | one chunk per screen, `chunks/qrl-screen[-<slug>]-<hash8>.hbc` (~1 KiB): state, DOM updaters and handlers, so `.hbc` count is O(screens) and the first tap costs 1 `evalChunk` |
| Handler | extracted when it reads only its screen's state, setters and safe globals; `import()` inside it is kept, so a tap loads the QRL chunk plus the feature chunk, never `vendor`, `app-main` or a route chunk |
| Patch | the tapped key maps through `__bn.bakedNodeIndex`; updaters write `__bn.bakedNode(idx)` and `__bn.commit()` |
| Escalation | `@if`/`@switch`/`@for`, any other hook or statement, or an unextracted handler (e.g. `setScreenGroup`) → `wake()`; state carries over in `globalThis.__bnResumableState` |
| Manifest | `resumable: true` or `"interaction"`, `resumableQrl: <extracted handler count>` |

## Expected result

| # | Check | How | Expect | Seen |
|---|---|---|---|---|
| E1 | A single-chunk app emits no map or chunk; a resumable split rewrites requires to logical IDs; the default shell wakes after 1 ms and `'interaction'` sets no timer | `node --input-type=module -e "import{splitNativeChunks as s}from'./packages/cli/src/native-chunks.ts';const e={isEntry:true,name:'app',fileName:'app.js',code:\"exports.go=()=>require('./chunks/f-x.js')\",moduleIds:[]},f=c=>({name:'feature',fileName:'chunks/f-x.js',code:c,moduleIds:[]}),a=s([e,f('1')],{resumable:true}),b=s([e,f('2')],{resumable:true}),i=s([e,f('1')],{resumable:true,wake:'interaction'});console.log(s([e]).chunkMap,a.chunkMap['app-main']===b.chunkMap['app-main'],a.chunkMap.feature===b.chunkMap.feature,a.js===b.js,a.extraChunks.some(c=>c.code.includes('require(\"feature\")')),a.js.includes('setTimeout(wake,1)'),i.js.includes('setTimeout'))"` | `undefined true false false true true false` | ✅ 2026-12-13 |
| E2 | The `vendor` group and its share rule | `packages/cli/src/build-bundle.ts:813-822` | `name: 'vendor'`, `minShareCount` `1` for React resumable, else `2` | ✅ 2026-12-13 read |
| E3 | Shells, frame wake, route split, QRL taps without `app-main`, `@if` escalation | `pnpm exec vitest run packages/cli/test/lazy-chunks.test.ts` with `cargo` on PATH and `BAKE_HEADLESS=$PWD/native/rust/target/release/bake_headless` | `17 passed` | ✅ 2026-12-13 |
| E4 | `'interaction'` fails on a baked screen with no user-input handler, counting only the 16 handler bits `frame.baked` keeps | `pnpm exec vitest run packages/cli/test/interaction-wake.test.ts` | `2 passed` | ✅ 2026-12-13 |

## Risks

| Risk | Signal | Response |
|---|---|---|
| The extractor accepts a handler with an outside dependency | a QRL tap throws or shows a wrong value | it rejects any free name not in its safe-global list; add a failing case to `lazy-chunks.test.ts` |
