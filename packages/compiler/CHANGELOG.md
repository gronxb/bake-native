# @bake-native/compiler

## 0.8.1

### Patch Changes

- 3f519e5: Native dev builds now accept the Tailwind CSS that `bake build` accepts, on iOS, Android, macOS and Windows:
  
  - `bake dev` no longer rejects Tailwind's `rounded-full` (`border-radius: calc(infinity * 1px)`). Tailwind folds that value to `2147483647px` only in a production build. The native CSS lowering now folds `calc(±infinity * <length>)` the same way.
  - `bake run <native target>` and `bake dev --once` no longer hand the native check Tailwind's source (`@source`, `@custom-variant`, `@theme`) or an empty stylesheet. They build for production and for development in one process, and Tailwind's per-file cache returned the other mode's result. Each mode now reads its stylesheets as a separate cache entry.
- Updated dependencies [e580eab]
- Updated dependencies [e580eab]
- Updated dependencies [e580eab]
- Updated dependencies [95dabd7]
- Updated dependencies [f6cd78e]
- Updated dependencies [e580eab]
  - @bake-native/core@0.8.1

## 0.8.0

### Patch Changes

- f3a2ff6: Extract static analysis, fail-closed checks, CSS lowering, resumable QRL extraction, Intl compilation, and `@tsrx/oxc` runtime dependency out of `bake-native` into `@bake-native/compiler`.
- Updated dependencies [36203be]
- Updated dependencies [b84fb87]
- Updated dependencies [15ce4e6]
- Updated dependencies [2e155fd]
- Updated dependencies [3e07edf]
- Updated dependencies [9cb670a]
- Updated dependencies [6ff2607]
- Updated dependencies [f07c673]
  - @bake-native/core@0.8.0
