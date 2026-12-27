---
'bake-native': minor
'@bake-native/codegen': minor
---

**Breaking change.** `permissions` in `bake.config.ts` now counts for macOS and Windows. `bake build` stops with `permission-missing` when the code calls a native part that needs a permission there and the config does not name it, or sets it to `false`. Before, the app built and the call failed on the user's computer.

- `bake package desktop` puts every permission that the config names into the app, used or not: the reason in `Info.plist` and the entitlement of a signed app on macOS, the device capability of an MSIX package on Windows. An over-the-air update cannot add them later.
- macOS needs a reason wherever it has a key, so `camera: true` is an error for an app with a `mac` target. Write `camera: 'Scan a receipt.'`, or `camera: { mac: false }`.
- `mac` and `windows` are new keys of an entry, and `{ target: 'mac', permissions }` and `{ target: 'windows', permissions }` override the shared ones.
- An installed native part that no code calls gives a warning when its permission has no entry.
- With your own `signing.entitlements` file the packager stops when the file does not set a key that the config asks for, and prints the line to add.
- `bake dev` for macOS and Windows warns where `bake build` stops.
- The package of a desktop app lists the permissions that the app has. Before, it repeated what its first bundle used, so `bake release check` passed updates that could not work. For a package from 0.13.0 it now prints that it cannot judge them.
