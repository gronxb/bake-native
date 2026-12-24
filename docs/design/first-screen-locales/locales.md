# Locales: one first screen per language, chosen before the first render

> **TL;DR** An app lists its `locales` and the build bakes a first screen for each. Every host resolves one locale before the first render and opens that screen. Today every host resolves the locale; native builds bake a first screen for the default locale only.

Status: Accepted, partly built · Owner: gronxb · Date: 2026-12-12 · Type: decision

## Problem

A screen baked in one language and adopted in another differs in its text: adoption keeps the views but rewrites every string, so views move.

Part of [first-screen-locales.md](../first-screen-locales.md). Hermes Intl on Android and Windows: [hermes-intl.md](../hermes-intl.md).

## Decision

We will resolve one app locale per launch and bake, open and render that locale only.

| Piece | Rule | Where |
|---|---|---|
| Config | `locales: ['en', 'ko', 'ar']`, the first the default; distinct BCP 47 tags, case-insensitive; none means one locale, `en` | `packages/core/cli/config.ts:1233-1270`, `packages/core/src/build-bundle.ts:387` |
| Manifest | `locales` lists the tags; `frames` maps each tag to its file: `frame.baked` (default), `frame.<tag>.baked` | `locales`: `packages/core/src/build.ts:1765`; `frames`: not written yet (E3), the target in [manifest.mdx](../../content/docs/reference/manifest.mdx#locales-and-frames) |
| API | `locale()` is one tag of `locales`, `dir()` is `'ltr'` or `'rtl'`; both synchronous, fixed for a screen's life | `packages/core/src/locale.js` |
| Resolution | the embedding app's language, the saved choice, the preferred languages in order, then `locales[0]` | native `native/rust/crates/bake-core/src/locale.rs`; web `packages/core/src/locale.js` |
| Match | an exact tag, else the same language and script, preferring a tag without a region | same files; `zh` script from region, `sr` is `Cyrl` |
| Native input | the core resolves when a root opens ([native-hosts.md](native-hosts.md)); JS gets `globalThis.__bakeAppLocale = { tag, dir }` | `bake_resolve_screen`, `bake_jsi_set_locale` |
| Web input | `navigator.languages`; saved choice in `localStorage` key `bakenative.locale` | `packages/core/src/locale.js` |
| `setLocale(tag)` | saves a declared tag for the next launch, `null` or `''` clears it; other tags throw `RangeError`; this launch keeps its locale; under a language of the embedding app it saves nothing and warns | `packages/core/src/locale.js` |
| Host pick | open `frames[locale()]`; no file means no first screen and a JS mount, never another language | [native-hosts.md](native-hosts.md) |
| Translations | the app's own library, initialized synchronously from `locale()`, strings in the bundle; no framework API | `tests/first-screen-locales/src/strings.js` |

Each host reads the saved choice once per process, so a choice counts from the next launch on.
It reads the system's languages when a root opens; an open root keeps its language.

`tests/locale/cases.json` holds the shared resolve and direction cases every resolver must pass.

The saved choice has the key `BakeNativeAppLocale.<app>`, with `app` from the manifest: the `name` in `package.json`.
A bundle without `app` saves nothing and warns.

`Intl` without a language follows the system, not the app, as on the web. Where the bundle carries FormatJS data, that is the first system language with data, in the same script.

Right to left: `dir()` is the `<html>` element's `dir`, else the tag's direction from its script or language.
The RTL scripts (Arabic, Hebrew, Thaana and more) and languages (`ar`, `fa`, `ur` and more) are in both files above.

The layout direction of a native root follows the app's locale, never the device.
The web sets `<html dir>` before the first render (`packages/core/src/build.ts:369-373`), so `:dir(rtl)` and `direction: rtl` apply.

| RTL rule | Detail |
|---|---|
| Layout | `core-rtl` (lane RT): inline direction in flex, grid and inline layout, `start`/`end`, logical properties, `:dir()`, bidi paragraph direction |
| Pending targets | `RTL_PENDING_TARGETS` (`packages/cli/cli/config/features.ts`) is empty; an RTL locale with a target in it is a config error naming it, never an LTR bake |
| Leaving the list | its parity5 RTL screen matches Chromium and its locale gate passes with `ar`; `support.rs` and `config.ts` drop it in one commit |

## Expected result

| # | Check | How | Expect | Seen |
|---|---|---|---|---|
| E1 | Resolver, saved choice, direction, web `locale()`, `<html dir>` and `setLocale` | `pnpm exec vitest run packages/core/src/locale.test.ts` | `9 passed` | ✅ 2026-12-23 |
| E2 | The core and the web resolve the shared cases alike | `cargo test -p bake-core locale` | every case passes | ✅ 2026-12-23 |
| E3 | `--bake` writes one file per locale | `packages/core/src/build.ts:1799-1801` (names), `1937-1961` (write) | a write for `frame.baked`, `frame.ko.baked`, `frame.ar.baked`; `frames` with 3 keys | ❌ 2026-12-12: only `frame.baked` is written (`1943`); nothing sets `frames` |
| E4 | Every native host hands in the locale | `git grep -n "set_locale\|nativeSetLocale" -- native` | a call in `uikit`, `android` and `bake-host-gpui` | ⏳ needs a run on each host |

## Risks

| Risk | Signal | Response |
|---|---|---|
| Two names for locale files | `packages/core/bundle-files.ts:144-146` and e2e expect `app.<tag>.baked`; the build bakes only `frame.baked` in `locales[0]` (`packages/cli/src/build-frames.ts`) | pick one with the rebuild |
