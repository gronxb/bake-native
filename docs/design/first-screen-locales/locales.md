# Locales: one first screen per language, chosen before the first render

> **TL;DR** An app lists its `locales` and the build bakes a first screen for each. Every host resolves one locale before the first render and opens that screen. Today the web does this; native builds bake the default locale only.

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
| API | `locale()` is one tag of `locales`, `dir()` is `'ltr'` or `'rtl'`; both synchronous, fixed for a screen's life | `packages/core/locale.js:104-127`, re-exported by `@bake-native/octane` |
| Resolution | saved choice, then the preferred languages in order, then `locales[0]` | `packages/core/locale.js:38-58` |
| Match | an exact tag, else the same language and script, preferring a tag without a region | `packages/core/locale.js:44-50`; `zh` script from region, `sr` is `Cyrl` |
| Native input | the host resolves once per process, with the rules of `resolveWithSaved` ([native-hosts.md](native-hosts.md)), and sets `globalThis.__bakeAppLocale = { tag, dir }` | `packages/core/locale.js:108`; no host sets it today |
| Web input | `navigator.languages`; saved choice in `localStorage` key `bakenative.locale` | `packages/core/locale.js:95-115` |
| `setLocale(tag)` | saves a declared tag for the next launch, `null` or `''` clears it; other tags throw `RangeError`; this launch keeps its locale | `packages/core/locale.js:129-150` |
| Host pick | open `frames[locale()]`; no file means no first screen and a JS mount, never another language | [native-hosts.md](native-hosts.md) |
| Translations | the app's own library, initialized synchronously from `locale()`, strings in the bundle; no framework API | `tests/first-screen-locales/src/strings.js` |

Each host reads the user's languages once per process, so every root of one launch agrees with the first screen it opened.
`tests/locale/cases.json` holds the shared resolve and direction cases every resolver must pass.

Right to left: `dir()` is the `<html>` element's `dir`, else the tag's direction from its script or language.
The RTL scripts (Arabic, Hebrew, Thaana, Syriac, N'Ko, Adlam and more) and languages (`ar`, `fa`, `ur`, `ps`, `sd`, `ug`, `ckb` and more) are in `packages/core/locale.js:60-80`.
The web sets `<html dir>` before the first render (`packages/core/src/build.ts:369-373`), so `:dir(rtl)` and `direction: rtl` apply.

| RTL rule | Detail |
|---|---|
| Layout | `core-rtl` (lane RT): inline direction in flex, grid and inline layout, `start`/`end`, logical properties, `:dir()`, bidi paragraph direction |
| Pending targets | `RTL_PENDING_TARGETS` is `['windows']` today; an RTL locale with it is a config error naming it, never an LTR bake |
| Leaving the list | its parity5 RTL screen matches Chromium and its locale gate passes with `ar`; `support.rs` and `config.ts` drop it in one commit |

## Expected result

| # | Check | How | Expect | Seen |
|---|---|---|---|---|
| E1 | Resolver, saved choice, direction, web `locale()`, `<html dir>` and `setLocale` | `pnpm exec vitest run packages/core/locale.test.ts` | `6 passed` | ✅ 2026-12-12 |
| E2 | An RTL locale with Windows fails the config | `bake build --target windows` on a config with `targets: ['windows'], locales: ['en','ar']` | `"ar" is written right to left, and windows does not lay out right-to-left text yet` | ✅ 2026-12-12, scratch probe, exit 2 |
| E3 | `--bake` writes one file per locale | `packages/core/src/build.ts:1799-1801` (names), `1937-1961` (write) | a write for `frame.baked`, `frame.ko.baked`, `frame.ar.baked`; `frames` with 3 keys | ❌ 2026-12-12: only `frame.baked` is written (`1943`); nothing sets `frames` |
| E4 | No native host hands in the locale | `git grep -n __bakeAppLocale -- native` | at least one host match | ❌ 2026-12-12: no match, so `locale()` is `locales[0]` |

## Risks

| Risk | Signal | Response |
|---|---|---|
| Two names for locale files | `packages/core/bundle-files.ts:144-146` and e2e expect `app.<tag>.baked`; the build bakes only `frame.baked` in `locales[0]` (`packages/cli/src/build-frames.ts`) | pick one with the rebuild |
