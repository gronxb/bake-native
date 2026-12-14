# @bake-native/testing-react

## 0.2.0

### Minor Changes

- 36203be: Add a production crash symbolication pipeline (`bake build` now composes TS/TSX/TSRX → JS → Hermes `.hbc` source maps with deterministic ECMA-426 Debug IDs into isolated `dist/symbols/<target>/`, and `bake symbolicate` resolves Hermes/web stacks, verifies symbol integrity, and integrates with Sentry/crash reporters) and introduce dedicated virtual component testing packages (`@bake-native/testing-react` and `@bake-native/testing-octane`) with `render`, Testing Library-style queries, `fireEvent`, `mockNativeModule`, `emitHostEvent`, `waitFor`, `cleanup`, and `octaneTestPlugin`.

### Patch Changes

- 3e07edf: Harden production crash symbolication (3-number Hermes frames, worker chunks, `--debug-id` scoping, path traversal checks, `sourceRoot`, multi-line dynamic-import lowering, and `--no-sourcemap` cleanup) and component test harness (`fireEvent.scroll`/`layout`/`focus`/`changeText`, `cleanup()` isolation, `octaneTestPlugin()` bare `'octane'` aliasing, native module mock event refcounting, and `@bake-native/core` `workspace:^` peer range).
- Updated dependencies [36203be]
- Updated dependencies [b84fb87]
- Updated dependencies [15ce4e6]
- Updated dependencies [2e155fd]
- Updated dependencies [d9959f2]
- Updated dependencies [3e07edf]
- Updated dependencies [9cb670a]
- Updated dependencies [6ff2607]
- Updated dependencies [f07c673]
  - @bake-native/core@0.8.0
  - @bake-native/react@0.8.0
