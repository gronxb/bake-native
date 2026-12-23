# #505: what would have to be published

A proposal. Nothing has been published. All `@bake-native/formatjs-*` packages answer 404 on npm (checked 2026-12-23). The sizes of the finished libraries come from the build slot and are marked "slot".

**Fixed requirement:** an app carries only the languages it names in `locales`, and an app without `locales` carries nothing.

## Language data: the first way

**All 687 languages in one archive, about 2.9 MB** (zstd). The build takes out only the languages the app names, so the app never carries the archive. The packages the code expects today hold one file per language, 17.2 MB packed. Both ways below use the archive.

## Two ways to deliver it

| | A: everything in `bake-native` | B: one package of its own |
|---|---|---|
| New package | none | `@bake-native/formatjs-android` |
| `bake-native` download today | 12.0 MB | 12.0 MB |
| `bake-native` download afterwards | 12.0 MB + 2.9 MB data + libraries (slot) | 12.0 MB, unchanged |
| Who downloads the addition | everyone, web-only developers too | only someone who builds Android with `locales` and one of the eight APIs |
| How it arrives | with `npm install` | the build downloads it on first use and checks its hash; the code for this exists |
| Building offline | works | the first build needs the network |
| Versions fit together | always | the build checks it |

Sizes are packed downloads. 12.0 MB is `bake-native` 0.12.0 on npm; 11.3 MB of it is the Android runtime AAR.

**B is approved by Audit; publishing is the user's decision and has not been asked yet.** Web-only developers pay nothing, and the build already knows how to fetch such a package.

## What package B contains

| Part | Contents | Size |
|---|---|---|
| Libraries | finished `libbakeapp-intl.so` for `arm64-v8a`, `armeabi-v7a`, `x86_64` | slot |
| Language data | all 687 locales in one archive | about 2.9 MB (zstd) |
| Notices | `LICENSE.md`, `THIRD_PARTY_NOTICES.html` | 346 kB unpacked, 17 kB compressed |

- **Version, decided:** always the same as `bake-native` (today that would be 0.12.0), because the library must come from the same commit as the Android runtime. The FormatJS version (2.3.3) stands inside the package, not in its version number. The code still says `2.3.3-bake.1` and must change.
- **Release, decided:** published in the same step as `bake-native` and before it. If the package is missing or incomplete, the release stops before `bake-native` goes out. Not built yet: today a separate workflow publishes the FormatJS packages, by hand and with the tag `next`.
- **Licence:** see the next section.

## Licences

Read from the notices file of the local 2.3.3-bake.1 build. This is not legal advice. The notices must be made again for the finished library.

| Part | Licence | What we must do |
|---|---|---|
| FormatJS adapter | MIT | ship `LICENSE.md` |
| Rust crates in the library | MIT or Apache-2.0; only Apache-2.0: `ciborium`; Zlib: `foldhash` | ship the notices file. **Gap:** 22 crates in the library are missing from it (#709) |
| LLVM libc++ (from the NDK, inside the Android libraries) | Apache-2.0 with LLVM exception | named in the notices since `test/505-licences` |
| ICU4X crates and the language data (Unicode CLDR) | Unicode License V3 | ship its text and copyright line; the notices file has both; the line that the language data falls under it is added (branch `test/505-licences`) |
| Rust standard library | MIT or Apache-2.0 | ship the notices file |

- Two entries look unusual. `fortanix-sgx-abi` (MPL-2.0) is the standard library's dependency for Intel SGX, and `r-efi` (MIT, Apache-2.0 or LGPL, our choice) is the one for UEFI. The three Android archives of the local build contain no object or symbol of either. They stay in the notices until the dependency tree for the Android targets confirms it after the library build.
- `package.json` said only `MIT`. The prepared copy (`pack/licence`) now says `MIT AND Unicode-3.0 AND Apache-2.0 AND Zlib AND Apache-2.0 WITH LLVM-exception`; the data package says `MIT AND Unicode-3.0`.
- An app that ships the library must show these notices too. **Gap:** the build puts only the MIT text of FormatJS into the app's licence list (`build-native.ts`, line 664), not the notices of the Rust crates, ICU4X and Unicode. Issue #709, before the final gate.

## Building without a network

- The first build with `locales` and one of the eight APIs needs the network. The copy is kept in the app's `.bake/formatjs` folder. A clean checkout, such as on CI, downloads again.
- The error (commit `20a21311a`, on `test/505-intl-rule`):

> @bake-native/formatjs-android@2.3.3-bake.1 could not be downloaded. This app needs it for Intl.PluralRules, Intl.ListFormat, because bake.config.ts sets `locales`. Could not reach registry.npmjs.org (ENOTFOUND) to download (address). Check the network connection and proxy, then build again. Later builds of this app with the same languages use the copy in (folder) and need no network.

- **Own npm mirror or no network, approved, written and tested on small packages (branch `test/505-installed`):** the app installs the package itself, and the build uses that copy. Order: installed package, `.bake/formatjs`, download. A wrong version is an error that names both versions and never leads to a download. The contents are checked by hash as after a download. The download error names the exact install command.
- The address registry.npmjs.org stays fixed in the code; `.npmrc` is not read.

## What the app carries

| `locales` and APIs | Uncompressed | Compressed |
|---|---|---|
| none | 0 | 0 |
| `ko`, only `PluralRules` | 139 bytes | 94 bytes |
| `ko`, all APIs | 134 kB | 32 kB |
| 10 languages, all APIs | 1.68 MB | 357 kB |

Data only. The library comes on top, once per ABI (slot). Measured on data files from my test generator.

## The whole set: every platform

**The host app needs only the Android package.** The others are listed so that one decision can cover the whole set.

| Platform | Package it would need | Contents | Size |
|---|---|---|---|
| Android | `@bake-native/formatjs-android` | libraries for three ABIs, language data, notices | about 2.9 MB data + libraries (slot) |
| iOS and macOS | `@bake-native/formatjs-apple` | libraries for iPhone, iPhone simulator and Mac (Apple silicon), language data, notices | not measured |
| Windows | `@bake-native/formatjs-windows` | library for x64, language data, notices | not measured |
| Web | none | the browser has all of `Intl` | 0 |

- None of them is on npm (404, checked again 2026-12-23). An app for iOS, macOS or Windows that uses one of the eight APIs with `locales` cannot be built today either.
- The form of the Apple and Windows packages is a proposal. Only the Android one has been worked out.
- The code also expects a fourth package, `@bake-native/formatjs-data`. It is not needed when each package carries the data.

## What works without publishing anything

On iOS, macOS, Android and Windows, without `locales` and without a package:

- **Work:** `Intl.NumberFormat`, `Intl.DateTimeFormat`, `Intl.Collator`, `Intl.getCanonicalLocales`, and with them `toLocaleString`, `toLocaleDateString`, `toLocaleTimeString` and `localeCompare`. Limit on Android: some number options give a wrong or empty result (#667).
- **Need the package:** `Intl.PluralRules`, `Intl.RelativeTimeFormat`, `Intl.ListFormat`, `Intl.DisplayNames`, `Intl.Segmenter`, `Intl.Locale`, `Intl.DurationFormat`, `Intl.supportedValuesOf`. Without it the build stops and names a replacement.
- **Missing with and without the package:** `formatRange` and `formatRangeToParts`.

## For comparison: what the code expects today

Four packages, version 2.3.3-bake.1. They ship static libraries and sources, so every app developer needs the NDK.

| Package | Packed | Contains |
|---|---|---|
| `@bake-native/formatjs-android` | 21.4 MB (local build with `armeabi-v7a`) | static libraries for three ABIs, C++ sources, headers |
| `@bake-native/formatjs-data` | 17.2 MB (local build) | 687 locales, one file each |
| `@bake-native/formatjs-apple` | not measured | the same for iOS and macOS |
| `@bake-native/formatjs-windows` | not measured | the same for Windows x64 |

The workflow that builds them fails on main (run 51094006685), so there is no complete set to measure. 
