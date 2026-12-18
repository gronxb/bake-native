# @bake-native/testing-react

## 0.2.5

### Patch Changes

- Updated dependencies [731504a]
- Updated dependencies [6976504]
- Updated dependencies [6976504]
- Updated dependencies [f64e6ff]
- Updated dependencies [e65af80]
- Updated dependencies [00d7db3]
- Updated dependencies [6976504]
- Updated dependencies [11dec8a]
- Updated dependencies [6976504]
- Updated dependencies [f547be5]
- Updated dependencies [25fc27c]
- Updated dependencies [5ba3b4c]
- Updated dependencies [0759392]
- Updated dependencies [1028a98]
- Updated dependencies [1364820]
- Updated dependencies [07c08d4]
- Updated dependencies [9ef3116]
- Updated dependencies [0807f1e]
- Updated dependencies [72f4e6b]
- Updated dependencies [6045174]
- Updated dependencies [e64e89a]
- Updated dependencies [6976504]
- Updated dependencies [dc62587]
- Updated dependencies [6516bea]
- Updated dependencies [963484e]
- Updated dependencies [f69c501]
- Updated dependencies [4284737]
- Updated dependencies [02b4655]
- Updated dependencies [a5be061]
- Updated dependencies [fa97243]
- Updated dependencies [e5a9bc7]
- Updated dependencies [67516da]
- Updated dependencies [0bacc96]
- Updated dependencies [3e97393]
  - @bake-native/core@0.12.0
  - @bake-native/react@0.12.0

## 0.2.4

### Patch Changes

- Updated dependencies [1ee0928]
- Updated dependencies [1ee0928]
- Updated dependencies [8f3c4f3]
- Updated dependencies [1ee0928]
  - @bake-native/core@0.11.0
  - @bake-native/react@0.11.0

## 0.2.3

### Patch Changes

- Updated dependencies [f32eed4]
- Updated dependencies [be47d31]
- Updated dependencies [c3df1a9]
- Updated dependencies [5b5632c]
- Updated dependencies [86d7aa0]
- Updated dependencies [b835cb0]
- Updated dependencies [be47d31]
- Updated dependencies [468b733]
- Updated dependencies [ad0a6be]
- Updated dependencies [be47d31]
- Updated dependencies [9726c56]
- Updated dependencies [1e541d9]
- Updated dependencies [be47d31]
  - @bake-native/core@0.10.0
  - @bake-native/react@0.10.0

## 0.2.2

### Patch Changes

- Updated dependencies [1ad7553]
- Updated dependencies [3c4573d]
- Updated dependencies [0c621fe]
- Updated dependencies [50aa659]
- Updated dependencies [2fe7de9]
- Updated dependencies [afad935]
- Updated dependencies [2fe7de9]
- Updated dependencies [6e52d40]
- Updated dependencies [2fe7de9]
- Updated dependencies [9c4677c]
- Updated dependencies [1ad7553]
- Updated dependencies [1ad7553]
- Updated dependencies [1ad7553]
- Updated dependencies [6e52d40]
- Updated dependencies [1ad7553]
- Updated dependencies [1ad7553]
- Updated dependencies [2fe7de9]
- Updated dependencies [1ad7553]
- Updated dependencies [cbb4d8d]
  - @bake-native/core@0.9.0
  - @bake-native/react@0.9.0

## 0.2.1

### Patch Changes

- e580eab: `@bake-native/testing-react` and `@bake-native/testing-octane` now provide the native `requestAnimationFrame` and `cancelAnimationFrame` globals in Node.js, so components that animate with them render in tests as on device (the React blank starter threw `ReferenceError: requestAnimationFrame is not defined`). Frames run every 16 ms with a `performance.now()` timestamp, follow fake timers, and are cleared by `cleanup()`; an environment that already has `requestAnimationFrame` keeps its own. Both packages now ship a README.
- Updated dependencies [e580eab]
- Updated dependencies [e580eab]
- Updated dependencies [e580eab]
- Updated dependencies [e580eab]
- Updated dependencies [95dabd7]
- Updated dependencies [f6cd78e]
- Updated dependencies [e580eab]
  - @bake-native/core@0.8.1
  - @bake-native/react@0.8.1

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
