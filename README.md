<h1 align="center">BakeNative</h1>

<p align="center">
  Cross-platform native UI framework that renders the first frame before JS boots — React or Octane + CSS for iOS, Android, macOS, Windows, and Web.
</p>

<p align="center">
  <a href="https://bake-native.com/docs">Docs</a> ·
  <a href="https://bake-native.com/docs/installation">Get started</a> ·
  <a href="https://bake-native.com/#lp-norrow">Watch Norrow launch</a> ·
  <a href="https://www.npmjs.com/package/@bake-native/react">npm</a>
</p>

[![Norrow runs on iOS, Android, macOS, Windows, and the web](docs/readme/bakenative-every-platform.gif)](https://bake-native.com/)

## Cold start on a real device

Recorded on a physical **iPhone 12** (iOS 26.6.1, Release) running the same Norrow shop with heavy startup JavaScript (a 10 MiB catalog of 12,580 products and a startup search index). BakeNative draws its build-time `frame.baked` first screen before Hermes finishes booting.

<table>
  <tr>
    <td width="50%" align="center">
      <a href="https://bake-native.com/#lp-norrow">
        <img src="docs/readme/norrow-iphone12-indexed.gif" alt="Greenfield cold start on iPhone 12: BakeNative 0.302 s vs Nitro UI 0.785 s vs Expo 1.037 s" />
      </a>
      <br />
      <strong>Greenfield cold start</strong> · <a href="docs/public/videos/norrow-iphone12-indexed.mp4">Watch MP4</a> · <a href="https://bake-native.com/#lp-norrow">Live demo</a>
      <br />
      <sub>Headline readable (6-take median): <b>BakeNative 302 ms</b> · Nitro UI 776.5 ms · Expo 1,045 ms</sub>
    </td>
    <td width="50%" align="center">
      <a href="https://bake-native.com/#lp-norrow">
        <img src="docs/readme/norrow-iphone12-brownfield-indexed.gif" alt="Brownfield cold start on iPhone 12: BakeNative 0.300 s vs Nitro UI 0.817 s vs Expo 1.035 s" />
      </a>
      <br />
      <strong>Brownfield cold start</strong> · <a href="docs/public/videos/norrow-iphone12-brownfield-indexed.mp4">Watch MP4</a> · <a href="https://bake-native.com/#lp-norrow">Live demo</a>
      <br />
      <sub>Headline readable, 0 prewarm (6-take median): <b>BakeNative 300 ms</b> · Nitro UI 817 ms · Expo 1,035 ms</sub>
    </td>
  </tr>
</table>

## Run the same screen on five platforms

Use Node.js 22.22.2 or newer. The platform toolchain includes `hermesc` and `bake-css-lint`; see [native setup](https://bake-native.com/docs/installation#native-tools) for overrides and platform prerequisites.

Choose React or Octane and a starter (`blank`, `tabs` or `shadcn`). Keep all five platforms selected.

```sh
pnpm create bake-app my-app
cd my-app
pnpm install
pnpm bake check
pnpm bake build
```

[Quick start](https://bake-native.com/docs/quick-start) includes commands for npm, pnpm, Yarn and Bun.

Each target gets a bundle in `dist/`. Edit one component and try the same interaction on another platform.

- [iOS or Android](docs/content/docs/guides/run-mobile.mdx) — run `pnpm bake run ios` or `pnpm bake run android`. Add `--device` for a connected phone.
- [macOS or Windows](docs/content/docs/guides/desktop.mdx) — run `pnpm bake run mac` or `pnpm bake run windows` using the prebuilt GPUI desktop host.
- [Web](https://bake-native.com/docs/quick-start#run-the-counter) — run `pnpm bake run web` to launch the browser.

For an existing app, [export an XCFramework or AAR](docs/content/docs/guides/binary-distribution.mdx).

## How it works

BakeNative's runtime is framework agnostic. The React and Octane adapters write to the
same Rust core. The browser build uses the DOM. The native hosts render with their
platform graphics and controls.

- **First screen at build time.** BakeNative can draw a deterministic first screen before Hermes starts. When the live tree matches, it reuses the views already on screen.
- **Start with one screen.** Embed a BakeNative screen in an existing app or use it as a standalone app. Apple hosts integrate through Swift Package Manager.
- **Know what ships.** The native build rejects unsupported features with a source location. Use `bake build --json` in tools and CI to get machine-readable diagnostics.

See [Brownfield first paint](https://bake-native.com/docs/concepts/instant-first-frame#brownfield-first-paint),
[Architecture](https://bake-native.com/docs/concepts/one-engine), and the
[platform support reference](https://bake-native.com/docs/reference/support).

## Build targets

| Target | Native host | How to build |
| --- | --- | --- |
| Web | Browser DOM | npm and Vite |
| iOS 16+ | Signal UIKit | Prebuilt runtime on Apple silicon or a source build |
| Android 10+ | Signal Android Views & RecyclerView | Maven runtime AAR or a source build |
| macOS 14+ | Rust GPUI (Metal) | Prebuilt host (`@bake-native/toolchain-darwin-arm64`) or Cargo for custom Rust modules/views |
| Windows 10 and 11 x64 | Rust GPUI (DirectX 11) | Prebuilt host (`@bake-native/toolchain-win32-x64`) or Cargo for custom Rust modules/views |

The [installation guide](https://bake-native.com/docs/installation) lists the prerequisites for each target.

## See it in use

- [Norrow](examples/norrow) is a shop with 3,000 products, bundled photography, and a baked first screen. Watch the [Greenfield and Brownfield stress demos](https://bake-native.com/#lp-norrow) and read the [real-device and desktop benchmark results](https://bake-native.com/docs/concepts/comparison).
- [shadcn](examples/shadcn) runs shared Tailwind and shadcn UI on the web and native targets.
- [React Native migration](https://bake-native.com/docs/guides/react-native) explains what to keep when moving an existing screen.

[Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Apache-2.0 license](LICENSE)
