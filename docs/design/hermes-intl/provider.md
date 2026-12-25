# Hermes Intl provider contract and build

> **TL;DR** `PlatformIntlBake.cpp` asks a provider eight ICU questions over length-prefixed byte messages; Windows answers from `icu.dll` inside `hermesvm.dll`. With no provider, `DateTimeFormat` and `NumberFormat` throw a `RangeError` and collation and case mapping fall back.

Status: Done on Windows; Android provider removed · Owner: gronxb · Date: 2026-12-12 · Type: reference

## Problem

Hermes' `lib/Platform/Intl/CMakeLists.txt` builds a backend only for Android with fbjni (`HERMES_IS_ANDROID`) or for Apple.
Any other platform is a `FATAL_ERROR`, so our backend needs its own build branch and a small, platform-neutral ICU interface.
Part of the main page [hermes-intl.md](../hermes-intl.md).

## Decision

**Build.** `tools/build-hermes/intl/hermes-cmake.ts` inserts `elseif(HERMES_INTL_BACKEND_SOURCES)` into that file in the pinned checkout, before configure.

The branch builds the given sources as `hermesPlatformIntl`; nothing else in the checkout changes.
The edit is idempotent, keeps line endings, and exits 1 when upstream's anchor moved.

| Flag | Android (`android.sh:122`) | Windows (`windows.ps1:136`) |
|---|---|---|
| `HERMES_ENABLE_INTL` | `ON` | `ON` |
| `HERMES_INTL_BACKEND_SOURCES` | `intl/PlatformIntlBake.cpp` | `intl/PlatformIntlBake.cpp;intl/bake_intl_windows.cpp` |
| `HERMES_INTL_BACKEND_INCLUDE` | `intl;native/rust/schema/generated/c` | the same |

**Contract.** Each call is `bake_intl_fn(ctx, request, request_len, out, cap, written) -> i32`; `bake_intl_provider` holds eight of them after `struct_size` and `ctx`.
A message is a sequence of fields: a string is a u32 little-endian byte length plus UTF-8, a number an f64 little-endian (`bake_intl_message.h`).

A call returns 0 on success.
When the answer does not fit in `cap`, it returns -8 with the length in `written`, and the caller retries with that size.

The caller starts at 512 bytes and tries 4 times.
Any other result answers nothing: formatting yields `""`, and compare and case mapping use the fallbacks below.

| Call | Request | Answer |
|---|---|---|
| `locales` | none | default locale, then the available locales joined by `\n`; the C++ layer adds `zh-TW` for `zh-Hant-TW`, as ECMA-402 asks |
| `locales` | an added locale, once per process | the locale with its likely script: `zh-Hant-TW` for `zh-TW`. Windows does not answer this yet (#1137): it ignores the request, so `icu.dll` gets `zh-TW` as it is |
| `time_zone` | zone name, or `""` for the default | canonical name, or `""` if invalid |
| `locale_info` | locale | calendar, numbering system, default hour cycle |
| `date_pattern` | locale, skeleton, dateStyle, timeStyle, hourCycle | ICU pattern |
| `date_format` | locale, time zone, pattern, epoch ms | (type, value) parts |
| `number_format` | locale, ICU number skeleton, value | (type, value) parts |
| `collate` | locale, sensitivity, ignorePunctuation (`"true"` or `""`), x, y | number |
| `case_map` | locale, `"upper"` or `"lower"`, text | text |

**Wire values.**

| Value | Form |
|---|---|
| Locale | BCP 47 tag plus the `-u-` keywords the provider needs (`ca`, `nu`, `co`, `kf`, `kn`), added by the C++ layer from the resolved options |
| Date skeleton | V8's characters: `MMM` and `d` for `{ month: 'short', day: 'numeric' }`; `h`/`H`/`K`/`k` by hour cycle; `B` for `dayPeriod`; `S` repeated `fractionalSecondDigits` times |
| Number skeleton | ICU's: `currency/EUR unit-width-narrow`, `percent scale/100`, `measure-unit/length-meter`, `compact-short`, `@@##`, `.00##`, `rounding-mode-half-up`, `group-off`, `sign-accounting-except-zero` |

**Install.** `bake_hermes_intl_install` keeps the first provider whose `struct_size` is large enough; the bridge's `bake_intl_install` forwards to it.

Windows needs no install: with none installed, the VM uses `bake_intl_windows_provider()`, resolved on the first call.

**Windows.** `bake_intl_windows.cpp` resolves 40 ICU C functions with `LoadLibraryExW(L"icu.dll", …, LOAD_LIBRARY_SEARCH_SYSTEM32)`.

`icu.dll` ships with Windows 10 1903 and later; without it every call fails, as with no provider.

The default locale is `GetUserDefaultLocaleName` without its sort suffix (`de-DE_phoneb`), else `en-US`; `determinism.js` can override it.

**Without a provider** (Android today, or Windows without `icu.dll`), Intl exists with no ICU behind it:

- `Intl.DateTimeFormat` and `Intl.NumberFormat` throw `RangeError`: "Intl is unavailable: the host has not installed its ICU provider".
- `Intl.Collator` and `localeCompare` compare UTF-16 code units; `toLocaleUpperCase` / `toLocaleLowerCase` map ASCII only.

## Expected result

| # | Check | How | Expect | Seen |
|---|---|---|---|---|
| E1 | The no-provider error text | `tools/build-hermes/intl/PlatformIntlBake.cpp:100` | `"Intl is unavailable: the host has not installed its ICU provider"` | ✅ 2026-12-12 |
| E2 | Buffer-too-small status and retry | `tools/build-hermes/intl/bake_intl_message.h:16`, `PlatformIntlBake.cpp:76` | `kBufferTooSmall = -8`; `out(512, '\0')`, `attempt < 4` | ✅ 2026-12-12 |
| E3 | Windows resolves 40 ICU functions from System32 | `tools/build-hermes/intl/bake_intl_windows.cpp:31` and `:81` | 40 `X(...)` entries; `LOAD_LIBRARY_SEARCH_SYSTEM32` | ✅ 2026-12-12 |
| E4 | Fallback collation is code-unit order | `tools/build-hermes/intl/PlatformIntlBake.cpp:1251` | `return x < y ? -1 : x > y ? 1 : 0;` | ✅ 2026-12-12 |
| E5 | The CMake edit is idempotent | `tools/build-hermes/intl/hermes-cmake.ts:20` | exits 0 when the file already names `HERMES_INTL_BACKEND_SOURCES` | ✅ 2026-12-12 |
| E6 | The contract header exists for a rebuild | `git ls-files native/rust/schema/generated/c/bake_intl_abi.h` | prints the path | ❌ 2026-12-12: no output; deleted in 297b3a75d |

## Risks

| Risk | Signal | Response |
|---|---|---|
| The include path names a deleted directory | E6 fails | restore it from `git show 297b3a75d^:native/rust/schema/generated/c/bake_intl_abi.h` to that path |
