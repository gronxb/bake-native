# examples/inspect

The `bake inspect` example: a ticker on a 1 s interval, a greeting fetched from
`https://api.example.com/greeting` (nothing answers there: tests mock it) and the app state
exposed with `exposeState` from `@bake-native/octane/devtools`. One e2e.com test file,
`tests/e2e/inspect/inspect.e2e.ts`, drives it on web and on the Windows app with the same
`clock`, `net` and `perf` fixtures (the repository's internal test tool, `packages/testing`). It is a
measurement pipeline (`tests/e2e/pipeline.inspect.config.ts`), not part of the E2E suite.

```powershell
pnpm --filter @bake-native/e2e-tests inspect:build     # dist/web + the debug Windows exes
pnpm --filter @bake-native/e2e-tests inspect           # both targets; --target web|windows, --repeat-each 20
```

By hand, against the debug app (`examples/windows/dist/BakeNative`, built with `--debug`):

```powershell
$env:BAKE_CLOCK = 'driven'; Start-Process examples\windows\dist\BakeNative\bakenative-standalone.exe
node packages/core/bake.ts inspect tree
node packages/core/bake.ts inspect net route '*/greeting' --json '{\"message\":\"Hi\"}'
node packages/core/bake.ts inspect act click e4        # the "Load greeting" button
node packages/core/bake.ts inspect clock until text Hi
node packages/core/bake.ts inspect state                # { "ticks": 0, "greeting": "Hi" }
node packages/core/bake.ts inspect prefer --scheme dark --locale ko-KR
```

The web build needs no server of its own: `inspect:build` writes `dist/web` and the e2e config
serves it.
