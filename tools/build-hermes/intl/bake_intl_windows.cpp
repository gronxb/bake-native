// The Windows Intl provider (native/rust/schema/intl.oschema, docs/design/hermes-intl.md): the
// ICU primitives Hermes' Intl backend (PlatformIntlBake.cpp) calls, over the ICU that ships with
// Windows 10 1903 and later (icu.dll, the C API of icu.h). The SDK has no import library for it,
// so the functions are resolved with LoadLibrary / GetProcAddress on first use; without icu.dll
// every call fails and Intl reports that it is unavailable. Built into hermesvm.dll: Windows
// hosts install nothing.

#define NOMINMAX
#include <windows.h>

#include <icu.h>

#include "bake_intl_abi.h"
#include "bake_intl_locales.h"
#include "bake_intl_message.h"

#include <algorithm>
#include <cmath>
#include <cstring>
#include <memory>
#include <mutex>
#include <string>
#include <unordered_map>
#include <utility>
#include <vector>

namespace {

using bake_intl::Reader;
using bake_intl::Writer;

#define BAKE_ICU_FUNCTIONS(X)                                                                   \
  X(u_strToLower)                                                                               \
  X(u_strToUpper)                                                                               \
  X(ucal_close)                                                                                 \
  X(ucal_getCanonicalTimeZoneID)                                                                \
  X(ucal_getDefaultTimeZone)                                                                    \
  X(ucal_getType)                                                                               \
  X(ucal_open)                                                                                  \
  X(ucal_openTimeZones)                                                                         \
  X(ucol_close)                                                                                 \
  X(ucol_open)                                                                                  \
  X(ucol_setAttribute)                                                                          \
  X(ucol_setStrength)                                                                           \
  X(ucol_strcoll)                                                                               \
  X(udat_close)                                                                                 \
  X(udat_formatForFields)                                                                       \
  X(udat_open)                                                                                  \
  X(udat_toPattern)                                                                             \
  X(udatpg_close)                                                                               \
  X(udatpg_getBestPatternWithOptions)                                                           \
  X(udatpg_open)                                                                                \
  X(uenum_close)                                                                                \
  X(uenum_unext)                                                                                \
  X(ufieldpositer_close)                                                                        \
  X(ufieldpositer_next)                                                                         \
  X(ufieldpositer_open)                                                                         \
  X(uloc_addLikelySubtags)                                                                      \
  X(uloc_countAvailable)                                                                        \
  X(uloc_forLanguageTag)                                                                        \
  X(uloc_getAvailable)                                                                          \
  X(uloc_toLanguageTag)                                                                         \
  X(uloc_toUnicodeLocaleType)                                                                   \
  X(unumf_close)                                                                                \
  X(unumf_closeResult)                                                                          \
  X(unumf_formatDouble)                                                                         \
  X(unumf_openForSkeletonAndLocale)                                                             \
  X(unumf_openResult)                                                                           \
  X(unumf_resultGetAllFieldPositions)                                                           \
  X(unumf_resultToString)                                                                       \
  X(unumsys_close)                                                                              \
  X(unumsys_getName)                                                                            \
  X(unumsys_open)

/// icu.dll's functions, resolved once.
struct Icu {
  bool ok = false;
#define BAKE_ICU_FIELD(name) decltype(&::name) name = nullptr;
  BAKE_ICU_FUNCTIONS(BAKE_ICU_FIELD)
#undef BAKE_ICU_FIELD

  Icu() {
    HMODULE m = LoadLibraryExW(L"icu.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
    if (!m)
      return;
#define BAKE_ICU_RESOLVE(name)                                                   \
  name = reinterpret_cast<decltype(&::name)>(GetProcAddress(m, #name));          \
  if (!name)                                                                     \
    return;
    BAKE_ICU_FUNCTIONS(BAKE_ICU_RESOLVE)
#undef BAKE_ICU_RESOLVE
    ok = true;
  }
};

const Icu *icu() {
  static const Icu *i = new Icu();
  return i->ok ? i : nullptr;
}

/// Calls `fill(buffer, capacity, &status)` (an ICU "preflight" API: returns the needed length)
/// and returns the UTF-16 result, growing the buffer once when it is too small.
template <typename F>
std::u16string icuString(F fill) {
  std::u16string s(64, u'\0');
  UErrorCode status = U_ZERO_ERROR;
  int32_t n = fill(reinterpret_cast<UChar *>(&s[0]), int32_t(s.size()), &status);
  if (status == U_BUFFER_OVERFLOW_ERROR || n > int32_t(s.size())) {
    s.assign(size_t(n) + 1, u'\0');
    status = U_ZERO_ERROR;
    n = fill(reinterpret_cast<UChar *>(&s[0]), int32_t(s.size()), &status);
  }
  if (U_FAILURE(status) || n < 0)
    return {};
  s.resize(size_t(n));
  return s;
}

std::u16string ascii(const char *s) {
  return std::u16string(s, s + std::strlen(s));
}

std::string narrow(const std::u16string &s) {
  std::string out;
  bake_intl::appendUTF8(out, s.data(), s.size());
  return out;
}

const UChar *uc(const std::u16string &s) {
  return reinterpret_cast<const UChar *>(s.c_str());
}

/// The ICU locale ID of a BCP 47 tag (keywords from its -u- extension included).
std::string localeId(const Icu &i, const std::u16string &tag) {
  char id[ULOC_FULLNAME_CAPACITY];
  UErrorCode status = U_ZERO_ERROR;
  int32_t parsed = 0;
  std::string t = narrow(tag);
  i.uloc_forLanguageTag(t.c_str(), id, int32_t(sizeof id), &parsed, &status);
  if (U_FAILURE(status))
    return "en_US";
  return id;
}

/// Serializes the calls that use ICU objects which are not thread-safe (date formats) and the
/// caches.
std::mutex &lock() {
  static auto *m = new std::mutex();
  return *m;
}

/// A small cache: cleared when it grows past its limit (formatters are cheap to recreate).
template <typename T, void (*Close)(T *)>
class Cache {
 public:
  ~Cache() = delete;
  T *get(const std::string &key) const {
    auto it = map_.find(key);
    return it == map_.end() ? nullptr : it->second;
  }
  void put(const std::string &key, T *value) {
    if (map_.size() >= 32) {
      for (auto &e : map_)
        Close(e.second);
      map_.clear();
    }
    map_.emplace(key, value);
  }

 private:
  std::unordered_map<std::string, T *> map_;
};

void closeDateFormat(UDateFormat *f) {
  icu()->udat_close(f);
}
void closeNumberFormatter(UNumberFormatter *f) {
  icu()->unumf_close(f);
}
void closeCollator(UCollator *c) {
  icu()->ucol_close(c);
}

auto &dateFormats() {
  static auto *c = new Cache<UDateFormat, closeDateFormat>();
  return *c;
}
auto &numberFormatters() {
  static auto *c = new Cache<UNumberFormatter, closeNumberFormatter>();
  return *c;
}
auto &collators() {
  static auto *c = new Cache<UCollator, closeCollator>();
  return *c;
}

/// One part per run of characters of one type; adjacent literals are joined.
void writeParts(Writer &w, const std::u16string &text, const std::vector<const char *> &types) {
  size_t start = 0;
  for (size_t i = 1; i <= text.size(); ++i) {
    if (i < text.size() && std::strcmp(types[i], types[start]) == 0)
      continue;
    w.str(types[start]).str(text.substr(start, i - start));
    start = i;
  }
}

/// The hour cycle of a pattern's hour field.
const char *hourCycleOf(const std::u16string &pattern) {
  bool quoted = false;
  for (char16_t c : pattern) {
    if (c == u'\'')
      quoted = !quoted;
    if (quoted)
      continue;
    if (c == u'h')
      return "h12";
    if (c == u'K')
      return "h11";
    if (c == u'H')
      return "h23";
    if (c == u'k')
      return "h24";
  }
  return "h23";
}

// ---- The calls (intl.oschema) -----------------------------------------------------------------

/// The user's locale, as Windows names it.
std::u16string userLocale() {
  wchar_t name[LOCALE_NAME_MAX_LENGTH];
  if (GetUserDefaultLocaleName(name, LOCALE_NAME_MAX_LENGTH) <= 0)
    return u"en-US";
  std::u16string user(reinterpret_cast<const char16_t *>(name));
  // A sort order suffix ("de-DE_phoneb") is not part of the tag.
  return user.substr(0, user.find(u'_'));
}

/// The tag of an ICU locale ID; empty when it has none.
std::u16string languageTag(const Icu &i, const char *id) {
  char tag[ULOC_FULLNAME_CAPACITY];
  UErrorCode status = U_ZERO_ERROR;
  i.uloc_toLanguageTag(id, tag, int32_t(sizeof tag), false, &status);
  return U_FAILURE(status) ? std::u16string() : ascii(tag);
}

/// "zh-Hant-TW" for "zh-TW", from CLDR's likely subtags in icu.dll; empty when it does not know.
std::u16string withLikelyScript(const Icu &i, const std::u16string &tag) {
  char id[ULOC_FULLNAME_CAPACITY];
  UErrorCode status = U_ZERO_ERROR;
  i.uloc_addLikelySubtags(localeId(i, tag).c_str(), id, int32_t(sizeof id), &status);
  return U_FAILURE(status) ? std::u16string() : languageTag(i, id);
}

/// () -> (default locale, available locales); (locale) -> (the locale with its likely script)
std::string locales(const Icu &i, Reader &r) {
  std::u16string request = r.str();
  Writer w;
  w.str(bake_intl::localeAnswer(
      request, userLocale(), [&](const std::u16string &tag) { return withLikelyScript(i, tag); }));
  if (!request.empty())
    return w.bytes();
  std::u16string list;
  int32_t n = i.uloc_countAvailable();
  for (int32_t k = 0; k < n; ++k) {
    std::u16string tag = languageTag(i, i.uloc_getAvailable(k));
    if (tag.empty())
      continue;
    if (!list.empty())
      list += u'\n';
    list += tag;
  }
  w.str(list);
  return w.bytes();
}

/// (name) -> (canonical ID or empty)
std::string timeZone(const Icu &i, Reader &r) {
  std::u16string name = r.str();
  std::u16string id;
  if (name.empty()) {
    id = icuString([&](UChar *b, int32_t cap, UErrorCode *s) { return i.ucal_getDefaultTimeZone(b, cap, s); });
  } else {
    // ICU's IDs, matched ASCII case-insensitively.
    static auto *ids = [&] {
      auto *m = new std::unordered_map<std::u16string, std::u16string>();
      UErrorCode status = U_ZERO_ERROR;
      UEnumeration *e = i.ucal_openTimeZones(&status);
      if (U_SUCCESS(status)) {
        int32_t len = 0;
        while (const UChar *z = i.uenum_unext(e, &len, &status)) {
          std::u16string zone(reinterpret_cast<const char16_t *>(z), size_t(len));
          std::u16string upper = zone;
          for (auto &c : upper)
            if (c >= u'a' && c <= u'z')
              c = char16_t(c - 32);
          m->emplace(std::move(upper), std::move(zone));
        }
        i.uenum_close(e);
      }
      return m;
    }();
    std::u16string upper = name;
    for (auto &c : upper)
      if (c >= u'a' && c <= u'z')
        c = char16_t(c - 32);
    auto it = ids->find(upper);
    if (it != ids->end())
      id = it->second;
  }
  if (!id.empty()) {
    UBool system = false;
    auto canonical = icuString([&](UChar *b, int32_t cap, UErrorCode *s) {
      return i.ucal_getCanonicalTimeZoneID(uc(id), int32_t(id.size()), b, cap, &system, s);
    });
    if (!canonical.empty())
      id = canonical;
  }
  Writer w;
  w.str(id);
  return w.bytes();
}

/// (locale) -> (calendar, numbering system, hour cycle)
std::string localeInfo(const Icu &i, Reader &r) {
  std::string id = localeId(i, r.str());
  std::u16string calendar = u"gregory", numbering = u"latn";
  UErrorCode status = U_ZERO_ERROR;
  UCalendar *cal = i.ucal_open(nullptr, 0, id.c_str(), UCAL_DEFAULT, &status);
  if (U_SUCCESS(status)) {
    const char *type = i.ucal_getType(cal, &status);
    if (U_SUCCESS(status) && type) {
      const char *bcp47 = i.uloc_toUnicodeLocaleType("ca", type);
      calendar = ascii(bcp47 ? bcp47 : type);
    }
    i.ucal_close(cal);
  }
  status = U_ZERO_ERROR;
  UNumberingSystem *ns = i.unumsys_open(id.c_str(), &status);
  if (U_SUCCESS(status)) {
    if (const char *name = i.unumsys_getName(ns))
      numbering = ascii(name);
    i.unumsys_close(ns);
  }
  const char *hourCycle = "h23";
  status = U_ZERO_ERROR;
  UDateTimePatternGenerator *g = i.udatpg_open(id.c_str(), &status);
  if (U_SUCCESS(status)) {
    auto pattern = icuString([&](UChar *b, int32_t cap, UErrorCode *s) {
      return i.udatpg_getBestPatternWithOptions(g, uc(u"j"), 1, UDATPG_MATCH_NO_OPTIONS, b, cap, s);
    });
    hourCycle = hourCycleOf(pattern);
    i.udatpg_close(g);
  }
  Writer w;
  w.str(calendar).str(numbering).str(hourCycle);
  return w.bytes();
}

UDateFormatStyle styleOf(const std::u16string &s) {
  if (s == u"full")
    return UDAT_FULL;
  if (s == u"long")
    return UDAT_LONG;
  if (s == u"medium")
    return UDAT_MEDIUM;
  if (s == u"short")
    return UDAT_SHORT;
  return UDAT_NONE;
}

/// (locale, skeleton, date style, time style, hour cycle) -> (pattern)
std::string datePattern(const Icu &i, Reader &r) {
  std::string id = localeId(i, r.str());
  std::u16string skeleton = r.str();
  UDateFormatStyle dateStyle = styleOf(r.str()), timeStyle = styleOf(r.str());
  std::u16string hourCycle = r.str();
  std::u16string pattern;
  UErrorCode status = U_ZERO_ERROR;
  if (!skeleton.empty()) {
    UDateTimePatternGenerator *g = i.udatpg_open(id.c_str(), &status);
    if (U_FAILURE(status))
      return {};
    pattern = icuString([&](UChar *b, int32_t cap, UErrorCode *s) {
      return i.udatpg_getBestPatternWithOptions(
          g, uc(skeleton), int32_t(skeleton.size()), UDATPG_MATCH_HOUR_FIELD_LENGTH, b, cap, s);
    });
    i.udatpg_close(g);
  } else {
    UDateFormat *f = i.udat_open(timeStyle, dateStyle, id.c_str(), nullptr, 0, nullptr, 0, &status);
    if (U_FAILURE(status))
      return {};
    pattern = icuString([&](UChar *b, int32_t cap, UErrorCode *s) { return i.udat_toPattern(f, false, b, cap, s); });
    i.udat_close(f);
    char16_t h = hourCycle == u"h11" ? u'K' : hourCycle == u"h12" ? u'h' : hourCycle == u"h23" ? u'H' : hourCycle == u"h24" ? u'k' : 0;
    if (h) {
      bool quoted = false;
      for (auto &c : pattern) {
        if (c == u'\'')
          quoted = !quoted;
        if (!quoted && (c == u'h' || c == u'H' || c == u'k' || c == u'K'))
          c = h;
      }
    }
  }
  if (pattern.empty())
    return {};
  Writer w;
  w.str(pattern);
  return w.bytes();
}

const char *dateType(int32_t field) {
  switch (field) {
    case UDAT_ERA_FIELD:
      return "era";
    case UDAT_YEAR_FIELD:
    case UDAT_YEAR_WOY_FIELD:
    case UDAT_EXTENDED_YEAR_FIELD:
      return "year";
    case UDAT_YEAR_NAME_FIELD:
      return "yearName";
    case 34: // UDAT_RELATED_YEAR_FIELD, which icu.h keeps internal
      return "relatedYear";
    case UDAT_MONTH_FIELD:
    case UDAT_STANDALONE_MONTH_FIELD:
      return "month";
    case UDAT_DATE_FIELD:
      return "day";
    case UDAT_DAY_OF_WEEK_FIELD:
    case UDAT_DOW_LOCAL_FIELD:
    case UDAT_STANDALONE_DAY_FIELD:
      return "weekday";
    case UDAT_AM_PM_FIELD:
    case UDAT_AM_PM_MIDNIGHT_NOON_FIELD:
    case UDAT_FLEXIBLE_DAY_PERIOD_FIELD:
      return "dayPeriod";
    case UDAT_HOUR_OF_DAY1_FIELD:
    case UDAT_HOUR_OF_DAY0_FIELD:
    case UDAT_HOUR1_FIELD:
    case UDAT_HOUR0_FIELD:
      return "hour";
    case UDAT_MINUTE_FIELD:
      return "minute";
    case UDAT_SECOND_FIELD:
      return "second";
    case UDAT_FRACTIONAL_SECOND_FIELD:
      return "fractionalSecond";
    case UDAT_TIMEZONE_FIELD:
    case UDAT_TIMEZONE_RFC_FIELD:
    case UDAT_TIMEZONE_GENERIC_FIELD:
    case UDAT_TIMEZONE_SPECIAL_FIELD:
    case UDAT_TIMEZONE_LOCALIZED_GMT_OFFSET_FIELD:
    case UDAT_TIMEZONE_ISO_FIELD:
    case UDAT_TIMEZONE_ISO_LOCAL_FIELD:
      return "timeZoneName";
    default:
      return "literal";
  }
}

/// (locale, time zone, pattern, time) -> parts
std::string dateFormat(const Icu &i, Reader &r) {
  std::u16string tag = r.str(), zone = r.str(), pattern = r.str();
  double time = r.num();
  std::string key = narrow(tag) + '\0' + narrow(zone) + '\0' + narrow(pattern);
  std::lock_guard<std::mutex> guard(lock());
  UDateFormat *f = dateFormats().get(key);
  if (!f) {
    std::string id = localeId(i, tag);
    UErrorCode status = U_ZERO_ERROR;
    f = i.udat_open(UDAT_PATTERN, UDAT_PATTERN, id.c_str(), uc(zone), int32_t(zone.size()), uc(pattern), int32_t(pattern.size()), &status);
    if (U_FAILURE(status))
      return {};
    dateFormats().put(key, f);
  }
  UErrorCode status = U_ZERO_ERROR;
  UFieldPositionIterator *fields = i.ufieldpositer_open(&status);
  if (U_FAILURE(status))
    return {};
  std::u16string text(64, u'\0');
  int32_t n = i.udat_formatForFields(f, time, reinterpret_cast<UChar *>(&text[0]), int32_t(text.size()), fields, &status);
  if (status == U_BUFFER_OVERFLOW_ERROR) {
    i.ufieldpositer_close(fields);
    status = U_ZERO_ERROR;
    fields = i.ufieldpositer_open(&status);
    text.assign(size_t(n) + 1, u'\0');
    n = i.udat_formatForFields(f, time, reinterpret_cast<UChar *>(&text[0]), int32_t(text.size()), fields, &status);
  }
  if (U_FAILURE(status)) {
    i.ufieldpositer_close(fields);
    return {};
  }
  text.resize(size_t(n));
  std::vector<const char *> types(text.size(), "literal");
  int32_t begin = 0, end = 0, field;
  while ((field = i.ufieldpositer_next(fields, &begin, &end)) >= 0) {
    for (int32_t k = std::max(begin, 0); k < end && k < int32_t(types.size()); ++k)
      types[k] = dateType(field);
  }
  i.ufieldpositer_close(fields);
  Writer w;
  writeParts(w, text, types);
  return w.bytes();
}

/// (locale, skeleton, value) -> parts
std::string numberFormat(const Icu &i, Reader &r) {
  std::u16string tag = r.str(), skeleton = r.str();
  double x = r.num();
  std::string key = narrow(tag) + '\0' + narrow(skeleton);
  UNumberFormatter *f;
  {
    std::lock_guard<std::mutex> guard(lock());
    f = numberFormatters().get(key);
    if (!f) {
      std::string id = localeId(i, tag);
      UErrorCode status = U_ZERO_ERROR;
      f = i.unumf_openForSkeletonAndLocale(uc(skeleton), int32_t(skeleton.size()), id.c_str(), &status);
      if (U_FAILURE(status))
        return {};
      numberFormatters().put(key, f);
    }
    // A formatter is immutable, but the cache may close it: format under the lock.
    UErrorCode status = U_ZERO_ERROR;
    UFormattedNumber *result = i.unumf_openResult(&status);
    if (U_FAILURE(status))
      return {};
    std::unique_ptr<UFormattedNumber, void (*)(UFormattedNumber *)> owned(result, [](UFormattedNumber *p) { icu()->unumf_closeResult(p); });
    i.unumf_formatDouble(f, x, result, &status);
    std::u16string text = icuString([&](UChar *b, int32_t cap, UErrorCode *s) { return i.unumf_resultToString(result, b, cap, s); });
    if (U_FAILURE(status))
      return {};
    UFieldPositionIterator *fields = i.ufieldpositer_open(&status);
    if (U_FAILURE(status))
      return {};
    i.unumf_resultGetAllFieldPositions(result, fields, &status);
    // Fields nest (a group separator inside the integer): the most specific one wins.
    std::vector<int> rank(text.size(), -1);
    std::vector<const char *> types(text.size(), "literal");
    bool negative = x < 0 || (x == 0 && std::signbit(x));
    int32_t begin = 0, end = 0, field;
    while ((field = i.ufieldpositer_next(fields, &begin, &end)) >= 0) {
      const char *type = "literal";
      int specific = 0;
      switch (field) {
        case UNUM_INTEGER_FIELD:
          type = x != x ? "nan" : (x == HUGE_VAL || x == -HUGE_VAL) ? "infinity" : "integer";
          break;
        case UNUM_FRACTION_FIELD:
          type = "fraction";
          break;
        case UNUM_DECIMAL_SEPARATOR_FIELD:
          type = "decimal", specific = 1;
          break;
        case UNUM_EXPONENT_SYMBOL_FIELD:
          type = "exponentSeparator";
          break;
        case UNUM_EXPONENT_SIGN_FIELD:
          type = "exponentMinusSign";
          break;
        case UNUM_EXPONENT_FIELD:
          type = "exponentInteger";
          break;
        case UNUM_GROUPING_SEPARATOR_FIELD:
          type = "group", specific = 1;
          break;
        case UNUM_CURRENCY_FIELD:
          type = "currency";
          break;
        case UNUM_PERCENT_FIELD:
          type = "percentSign";
          break;
        case UNUM_PERMILL_FIELD:
          type = "permilleSign";
          break;
        case UNUM_SIGN_FIELD:
          type = negative ? "minusSign" : "plusSign";
          break;
        case UNUM_MEASURE_UNIT_FIELD:
          type = "unit";
          break;
        case UNUM_COMPACT_FIELD:
          type = "compact";
          break;
        default:
          continue;
      }
      for (int32_t k = std::max(begin, 0); k < end && k < int32_t(types.size()); ++k) {
        if (specific >= rank[k]) {
          rank[k] = specific;
          types[k] = type;
        }
      }
    }
    i.ufieldpositer_close(fields);
    Writer w;
    writeParts(w, text, types);
    return w.bytes();
  }
}

/// (locale, sensitivity, ignore punctuation, x, y) -> (number)
std::string collate(const Icu &i, Reader &r) {
  std::u16string tag = r.str(), sensitivity = r.str(), punctuation = r.str(), x = r.str(), y = r.str();
  std::string key = narrow(tag) + '\0' + narrow(sensitivity) + '\0' + narrow(punctuation);
  std::lock_guard<std::mutex> guard(lock());
  UCollator *c = collators().get(key);
  if (!c) {
    std::string id = localeId(i, tag);
    UErrorCode status = U_ZERO_ERROR;
    c = i.ucol_open(id.c_str(), &status);
    if (U_FAILURE(status))
      return {};
    // ECMA-402 sensitivities as V8 maps them onto ICU strengths.
    i.ucol_setStrength(c, sensitivity == u"base" || sensitivity == u"case" ? UCOL_PRIMARY
                          : sensitivity == u"accent"                     ? UCOL_SECONDARY
                                                                         : UCOL_TERTIARY);
    if (sensitivity == u"case")
      i.ucol_setAttribute(c, UCOL_CASE_LEVEL, UCOL_ON, &status);
    if (punctuation == u"true")
      i.ucol_setAttribute(c, UCOL_ALTERNATE_HANDLING, UCOL_SHIFTED, &status);
    collators().put(key, c);
  }
  UCollationResult result = i.ucol_strcoll(c, uc(x), int32_t(x.size()), uc(y), int32_t(y.size()));
  Writer w;
  w.num(result == UCOL_LESS ? -1 : result == UCOL_GREATER ? 1 : 0);
  return w.bytes();
}

/// (locale, "upper" or "lower", text) -> (text)
std::string caseMap(const Icu &i, Reader &r) {
  std::string id = localeId(i, r.str());
  bool upper = r.str() == u"upper";
  std::u16string text = r.str();
  auto mapped = icuString([&](UChar *b, int32_t cap, UErrorCode *s) {
    return upper ? i.u_strToUpper(b, cap, uc(text), int32_t(text.size()), id.c_str(), s)
                 : i.u_strToLower(b, cap, uc(text), int32_t(text.size()), id.c_str(), s);
  });
  if (mapped.empty() && !text.empty())
    return {};
  Writer w;
  w.str(mapped);
  return w.bytes();
}

/// The C entry of one call: decode, run, deliver.
template <std::string (*Call)(const Icu &, Reader &)>
int32_t entry(void *, const uint8_t *request, size_t request_len, uint8_t *out, size_t cap, size_t *written) {
  const Icu *i = icu();
  if (!i)
    return bake_intl::kFailed;
  Reader r(request, request_len);
  std::string answer;
  try {
    answer = Call(*i, r);
  } catch (...) {
    return bake_intl::kFailed;
  }
  if (answer.empty())
    return bake_intl::kFailed;
  return bake_intl::deliver(answer, out, cap, written);
}

} // namespace

const bake_intl_provider *bake_intl_windows_provider() {
  static const bake_intl_provider provider = {
      sizeof(bake_intl_provider),
      nullptr,
      entry<locales>,
      entry<timeZone>,
      entry<localeInfo>,
      entry<datePattern>,
      entry<dateFormat>,
      entry<numberFormat>,
      entry<collate>,
      entry<caseMap>,
  };
  return icu() ? &provider : nullptr;
}
