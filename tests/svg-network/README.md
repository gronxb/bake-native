# Check page for #695: a network SVG that contains text

Not for merging. Run once on each platform, from this branch, at the repository root after `pnpm install` and `pnpm build`.
`BAKE_DEV_CHECKS=1` gives a normal bundle the development checks, so no dev server is needed. The device needs internet access.

| Platform | Command |
|---|---|
| iOS | `BAKE_DEV_CHECKS=1 node packages/cli/dist/bake.js run ios --root tests/svg-network --no-dev --bakenative .` |
| macOS | `BAKE_DEV_CHECKS=1 node packages/cli/dist/bake.js run mac --root tests/svg-network --no-dev --bakenative .` |
| Android | `BAKE_DEV_CHECKS=1 node packages/cli/dist/bake.js package android --root tests/svg-network --standalone --apk --bakenative .`, then install the APK |

Wait five seconds, then take one screenshot. It passes when all of this is true:

- Both grey boxes show a horizontal line at half height, and neither shows the text `Mon`.
- `Images loaded: 2`
- `SVG text warnings: 1` (two images, one source, one warning)

`Images loaded: 0` means no network or a refused image: report that, it is not a pass.

Then once more with `--release` and without `BAKE_DEV_CHECKS`: the same picture with `SVG text warnings: 0`.

`chart/` is the chart of the styling guide, as printed there, for its picture.
