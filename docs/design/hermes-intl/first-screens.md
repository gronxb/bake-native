# Intl in baked first screens, and its cost

> **TL;DR** A baked first render that reads an Intl formatter or a locale-dependent method fails the build. While a module loads, such a read fails only when it changes the screen. A frame holds no device ICU string. Reuse formatters: each format is one provider call.

Status: Done · Owner: gronxb · Date: 2026-12-12 · Type: reference

## Problem

Locale is a first-screen input ([first-screen-locales.md](../first-screen-locales.md)).
A string formatted by one machine's ICU in a baked frame would differ from the device's, so the frame would lie.
Part of the main page [hermes-intl.md](../hermes-intl.md).

## Decision

**Bake.** The bake renders the first commit with recording stand-ins (`packages/core/src/bake-prelude.js`) for:

- the `Intl` constructors and `supportedValuesOf` (not `Locale` and `getCanonicalLocales`, whose answer is in their arguments);
- `Date.prototype.toLocaleString`, `toLocaleDateString`, `toLocaleTimeString`, and `Number` and `Array` `toLocaleString`;
- `String.prototype.localeCompare`, `toLocaleUpperCase` and `toLocaleLowerCase`.

A first render that reads any of them fails the build at that line. While a module loads, only a read that changes the screen does; rows E6 and E7 of [runtime-values.md](../first-screen-locales/runtime-values.md) prove it.

The fix says to format in an effect, or to sort and map case deterministically: code point order, `toUpperCase` / `toLowerCase`.
So the frame depends only on the locale, and the formatted values arrive right after the first commit as ordinary updates.

**Runtime.** The app's locale is not the default of the Intl constructors: no native host sets it yet (`packages/core/src/locale.js`).
Pass a locale to a constructor or a `toLocale*` call when the text must follow the app's language.

**Cost.**

| Operation | Provider calls | Advice |
|---|---|---|
| `format` / `formatToParts` of an Intl object | one per call (a direct function call on Windows) | reuse formatters in lists, as on the web |
| `new Intl.DateTimeFormat(…)` | one extra `date_pattern` | construct once |
| `localeCompare`, `Intl.Collator.prototype.compare` | one per comparison | for a large sort reuse one `Intl.Collator`, or sort by a precomputed key |

Size: the backend adds Hermes' Intl objects and `PlatformIntlBake` to `libhermesvm`, and no ICU data. The measured sizes are in PR #281 (commit a039beeee).

## Expected result

| # | Check | How | Expect | Seen |
|---|---|---|---|---|
| E1 | Locale and zone become the Intl defaults | `pnpm exec vitest run packages/core/determinism.test.ts` | `5 passed`, including "locale and zone become the Intl defaults where Intl exists" | ❌ 2026-12-23: this file and `determinism.js` are gone; no test replaces the row |
| E2 | The fix names an effect or a deterministic form | `pnpm exec vitest run packages/cli/test/first-screen-report.test.ts` | `7 passed`; `localeCompare()` fix matches "a code point comparison" | ✅ 2026-12-23 |
| E3 | Intl in a first render fails at its line | `tests/fail-closed/apps-first-screen.test.ts` | the `first-screen-intl` app fails with `first-screen-read` at `src/App.tsrx:6`, "the first render reads Intl.NumberFormat" | ⏳ the suite runs cargo builds |
| E4 | The prelude swaps the locale methods | `packages/core/src/bake-prelude.js:392-422` | `Number`, `Array` and `Date` `toLocale*` swapped, then `localeCompare` and both case methods | ✅ 2026-12-23 |
