# Network SVG that contains text (#695)

Check page, not for merging. A server on this machine serves two SVGs with the same three bars: `chart.svg`
also contains the text "Mon Tue Wed", `plain.svg` does not. The page shows `chart.svg` twice and `plain.svg`
once, and mounts all three again after 4 seconds.

## Android on apksim (Mac)

```sh
pnpm install --frozen-lockfile   # also builds the packages
node tests/svg-network/check.mjs android --serial apksim:<instance>
```

Needs the Android Hermes files and `agent-device` 0.22.8 or later. It builds the
Brownfield app with this one screen, installs and opens it. `--skip-rust` reuses the Rust library, `--host <address>` replaces
the address of this machine. The simulator must reach that address.

The run stops when the page is not built from this checkout, for example when `@bake-native/octane` comes from npm. It
prints the commit it was built from. `--build-only` stops after that check, before Rust, Gradle and the simulator.

## Windows

```sh
node tests/svg-network/check.mjs windows --app <bakenative-app.exe> --probe <bakenative-win-probe.exe>
```

## Expected

Exactly one log line, also after the second render:

```
BakeNative: the SVG http://<address>/chart.svg contains text, and SVG text is not drawn. Instead: place `Text` over the SVG, e.g. `<Text style={{ position: "absolute" }}>Label</Text>` (image-svg-text).
```

On the page: `Renders: 2`, `Images loaded: 6, failed: 0`, `SVG text warnings: 1`. The picture (`out/`) shows the three bars and
the line in every box, and no text in any box. With `--release-checks` there is no line and the count is 0.
An apksim pass counts as "apksim", not as an emulator or a phone.
