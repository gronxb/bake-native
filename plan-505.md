# #505: the FormatJS part of `Intl` on Android

Comes after #488 PR A. Slot order: #441, PR A, #505. Nothing is implemented.

## What this is about

| `Intl` member | From | State on Android |
|---|---|---|
| `NumberFormat`, `DateTimeFormat`, `Collator`, `getCanonicalLocales` | Hermes with Android's own ICU | works without FormatJS; Android 9 is tested separately (branch `test/intl-android-9`) |
| `PluralRules`, `RelativeTimeFormat`, `ListFormat`, `DisplayNames`, `Segmenter`, `Locale`, `DurationFormat`, `supportedValuesOf` | FormatJS | needs `locales` in `bake.config.ts`; the build stops, because the packages are not on npm; and even with the packages, the library never gets into the app |

It is not known whether the host app uses any of the second group.

## Design (variant C, preferred by Audit)

1. One finished `libbakeapp-intl.so` per ABI (`arm64-v8a`, `armeabi-v7a`, `x86_64`). App developers need no NDK.
2. The language data of the chosen `locales` is a file in the bundle. The library maps it and reads only what is asked for.
3. `libbakenative.so` exports the JSI names the library uses, as a fixed list that `elf.ts` checks. The library must not have its own copy of JSI: with one, errors lose their type (shown on arm64).
4. The library is built from the same commit as `libbakenative.so`. Loading compares the exact version and says what to rebuild.
5. The library turns every C++ exception into a JavaScript error with its text.
6. An app without `locales` gets no library and no data. The exports of point 3 are the only thing it carries; their size is measured.

**How it gets into the app**

| App | How |
|---|---|
| from our CLI | the CLI adds the library to `greenfield/jni-libs.txt`, which the template already reads |
| host app with the runtime AAR | open: a second AAR in the same Maven folder, or inside the feature AAR; decided after the sizes are known |
| `bake package android` (feature AAR) | data goes into the AAR's assets; the library must not be in two feature AARs, or Gradle stops with a duplicate file |

## An API we do not provide is a clear error

| Case | Today | Plan |
|---|---|---|
| `new Intl.PluralRules()` without `locales` | build error with line and alternative | stays |
| `const n = 'PluralRules'; Intl[n]`, `let i = Intl`, `const g = globalThis; g.Intl.X` | build error with the line: the bundler inlines these first (tested, React and Octane) | stays |
| `Intl['Plural' + k]`, `{...Intl}`, `Intl` passed to a function, `Reflect.get(Intl, …)` | nothing reported, `undefined` in release | with `locales`: linked, all eight APIs when the name is not known. Without: build error with the line |
| `formatRange`, `formatRangeToParts` on number and date formatters | nothing reported, `undefined is not a function` | build error, unless a `typeof` check guards it |
| library missing in the finished APK or AAB | not checked | build error that names the ABI and the file |
| library missing at run time | "Rebuild the native host…" | names the file and the step that adds it |

## Order and proof

| Step | What | Needs |
|---|---|---|
| 1 | error across two libraries, 32-bit | slot: Hermes for `armeabi-v7a` (approved, own output folder); the run in QEMU with Android 7.0 system files waits for an answer |
| 2 | loading time for 1 and 10 languages, peak memory | slot: C++ only; then the phone for a few minutes |
| 3 | size: one library, or one per API; size of the exports | same build as step 2 |
| 4 | code, checks, docs | no slot |
| 5 | CLI app, AAR host app and feature AAR, both ABIs: library is in the APK, and `Intl.PluralRules` answers | slot: cargo and Gradle |
| 6 | `ko`, `en`, `ar` (six plural forms) against Chromium on API 28 | arm64 code: emulator on the Air. 32-bit: translated ARM code on an x86 emulator in CI, not approved yet; the job is text only (`ci-x86-emulator.txt`) |
| 7 | same app next to React Native | emulator on the Air |

Steps 1 and 2 stop the plan if they fail. The script for 1 to 3 is `slot505.ps1`; it has not run.

## Minimum versions

The docs name the minimum `compileSdk`, AGP and Kotlin versions, and a version that is too old is a clear build error with the version found and the version needed. One too old version of each is tested. Today only `compileSdk` 35 is declared in the AAR.

## Open

- Whether the host app uses any of the eight APIs. If not, this can wait.
- `armeabi-v7a`: the exception test is planned in QEMU with Android 7.0 system files (not run yet), no app has run. Android 7.0 is not Android 9: its loader and C++ runtime differ, so a pass there is only a first hint. No 32-bit device is available, and #489 does not close on this.
- What gets published: `npm-list.md`.
- The red tests are on branch `feat/505-formatjs-android` (`packages/cli/test/intl-indirect.test.ts`), not pushed. `bake dev` is not covered by them.
- `signDisplay` and other number options below API 37: #667, not part of this work.
- `docs/design/hermes-intl.md` says Android has no provider. This PR corrects it.
