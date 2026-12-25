#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/// The JS thread, synchronously, while a script formats: answer `request` in `out` (`written`
/// bytes) and return 0. An answer longer than `cap`: write its length in `written` and return
/// -8 (buffer_too_small); the call is repeated with a buffer that size. Any other negative
/// value fails the call (the backend formats nothing or falls back as docs/design/hermes-intl.md
/// says). Must not call back into JS.
typedef int32_t (*bake_intl_fn)(void *ctx, const uint8_t *request, size_t request_len, uint8_t *out, size_t cap, size_t *written);

/// One per process; copied by `bake_hermes_intl_install`. `ctx` lives for the process.
typedef struct bake_intl_provider {
  uint32_t struct_size;
  void *ctx;
  /// () -> (default locale, available locales: one tag per line). (locale) -> (the locale with the script of CLDR's
  /// likely subtags: "zh-Hant-TW" for "zh-TW"). Windows does not answer the second yet: bake_intl_windows.cpp ignores the
  /// request and gives its default locale (#1137).
  bake_intl_fn locales;
  /// (name: empty for the device's zone) -> (canonical IANA ID, the name matched ASCII
  /// case-insensitively; empty when the name is unknown)
  bake_intl_fn time_zone;
  /// (locale) -> (default calendar, default numbering system, default hour cycle: h11, h12,
  /// h23 or h24)
  bake_intl_fn locale_info;
  /// (locale, skeleton, date style, time style, hour cycle) -> (pattern). A non-empty
  /// skeleton is an ICU date skeleton for the best pattern; otherwise the styles ("full",
  /// "long", "medium", "short" or empty) select the locale's pattern, and a non-empty hour
  /// cycle replaces its hour field.
  bake_intl_fn date_pattern;
  /// (locale, time zone, pattern, epoch milliseconds) -> parts
  bake_intl_fn date_format;
  /// (locale, ICU number skeleton, value) -> parts
  bake_intl_fn number_format;
  /// (locale, sensitivity: base, accent, case or variant, ignore punctuation: "true" or
  /// empty, x, y) -> (number: negative, 0 or positive)
  bake_intl_fn collate;
  /// (locale, "upper" or "lower", text) -> (text)
  bake_intl_fn case_map;
} bake_intl_provider;

#ifdef __cplusplus
}
#endif
