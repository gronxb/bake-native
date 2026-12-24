# @bake-native/testing-react

## 0.2.6

### Patch Changes

- d5b860e: **Breaking:** remove the `@bake-native/react/signal` entry and its alternate reconciler. Import `List` from `@bake-native/react`. Custom Node hosts and the React testing utilities can use `reactRenderer.createRoot(driver, options)` from `@bake-native/react/renderer`. Native bundles still use `mount(App)` from that entry.
  
  React and Octane now route native Modal close requests through `onRequestClose` even when it is the only handler. The Modal stays open until the app changes `visible`.
  
  A native Switch now keeps an explicit `value={false}` when `aria-checked` is true. Removing the value lets the accessibility attribute take effect again.
  
  **Breaking:** an app-registered custom view (type ID 100 or above) no longer receives the top-level `points` prop. Put the data in `customPayload` and read it there in the native view: `<CustomView customTypeId={100} points={data} />` becomes `<CustomView customTypeId={100} customPayload={{ points: data }} />`. The old form is an error that names `customPayload`: in the build where the type ID is visible, otherwise in development. The built-in Chart still accepts `points`.
- Updated dependencies [18bc62e]
- Updated dependencies [a8f25be]
- Updated dependencies [55a7192]
- Updated dependencies [55a7192]
- Updated dependencies [f82a20f]
- Updated dependencies [ddb8ead]
- Updated dependencies [55a7192]
- Updated dependencies [2f1c968]
- Updated dependencies [8a3f6c3]
- Updated dependencies [52e0fd3]
- Updated dependencies [6788003]
- Updated dependencies [55a7192]
- Updated dependencies [87994da]
- Updated dependencies [55a7192]
- Updated dependencies [2f1c968]
- Updated dependencies [4b15d25]
- Updated dependencies [e136dc2]
- Updated dependencies [8e95b21]
- Updated dependencies [a008b83]
- Updated dependencies [0009b1d]
- Updated dependencies [14c382a]
- Updated dependencies [363bba7]
- Updated dependencies [7a28dde]
- Updated dependencies [7a6d587]
- Updated dependencies [7d4d90f]
- Updated dependencies [dbb46be]
- Updated dependencies [07d7195]
- Updated dependencies [d378bb7]
- Updated dependencies [18bc62e]
- Updated dependencies [4571b1c]
- Updated dependencies [834c3b1]
- Updated dependencies [32a3872]
- Updated dependencies [cd2391e]
- Updated dependencies [eb2862a]
- Updated dependencies [31b3670]
- Updated dependencies [2a4fc42]
- Updated dependencies [92030e1]
- Updated dependencies [d92a6cd]
- Updated dependencies [e360be3]
- Updated dependencies [d36ca89]
- Updated dependencies [5db3ba9]
- Updated dependencies [b00aa60]
- Updated dependencies [761d4b5]
- Updated dependencies [8c69520]
- Updated dependencies [92030e1]
- Updated dependencies [d4786fa]
- Updated dependencies [01401ac]
- Updated dependencies [fb66628]
- Updated dependencies [54c5336]
- Updated dependencies [18bc62e]
- Updated dependencies [f14528d]
- Updated dependencies [89d5d2d]
- Updated dependencies [ade1ffa]
- Updated dependencies [8866952]
- Updated dependencies [3dcfed0]
- Updated dependencies [18bc62e]
- Updated dependencies [390b080]
- Updated dependencies [1cf6b50]
- Updated dependencies [291fc15]
- Updated dependencies [d5b860e]
- Updated dependencies [c06850d]
- Updated dependencies [f14528d]
- Updated dependencies [6c3b624]
- Updated dependencies [d4786fa]
- Updated dependencies [3e0b11c]
- Updated dependencies [d4786fa]
- Updated dependencies [d4786fa]
- Updated dependencies [33c8c67]
- Updated dependencies [87994da]
- Updated dependencies [e1f87b9]
- Updated dependencies [5db3ba9]
- Updated dependencies [c9bea34]
- Updated dependencies [d345b29]
- Updated dependencies [44d0fab]
- Updated dependencies [f82a20f]
- Updated dependencies [08ae073]
- Updated dependencies [7e85eb7]
- Updated dependencies [bff0c31]
- Updated dependencies [60e8a8a]
- Updated dependencies [d4786fa]
- Updated dependencies [4b7de80]
- Updated dependencies [8f07c74]
- Updated dependencies [2f1c968]
- Updated dependencies [577e803]
- Updated dependencies [e56b79f]
- Updated dependencies [fe00f70]
- Updated dependencies [e2da628]
- Updated dependencies [ef24eb6]
- Updated dependencies [4f7e246]
- Updated dependencies [5f819c1]
- Updated dependencies [8f4a0c5]
- Updated dependencies [b31bc32]
- Updated dependencies [b69fed4]
- Updated dependencies [d036724]
  - @bake-native/core@0.13.0
  - @bake-native/react@0.13.0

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
