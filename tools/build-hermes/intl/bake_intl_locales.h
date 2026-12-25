/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// The list of locales the platform has, and the lookup in it. PlatformIntlBake.cpp asks the provider once per process.
// The lookup is that of Hermes' Apple backend. bake_intl_locales.test.ts compiles this file alone.
#pragma once

#include <algorithm>
#include <optional>
#include <string>
#include <string_view>
#include <unordered_set>
#include <vector>

namespace bake_intl {

/// "zh-TW" for "zh-Hant-TW"; nullopt for a tag that does not start with a language, a script and a region.
inline std::optional<std::u16string> withoutScript(std::u16string_view tag) {
  size_t script = tag.find(u'-');
  if (script == std::u16string_view::npos || tag.size() < script + 6 || tag[script + 5] != u'-')
    return std::nullopt;
  // Of the subtags after a language only a script is four letters long.
  std::u16string_view name = tag.substr(script + 1, 4);
  if (!std::all_of(name.begin(), name.end(), [](char16_t c) { return (c | 0x20) >= u'a' && (c | 0x20) <= u'z'; }))
    return std::nullopt;
  return std::u16string(tag.substr(0, script)).append(tag.substr(script + 5));
}

/// Completes a system's list of locales: "zh-TW" for "zh-Hant-TW". For every native host, whatever its list comes from.
///
/// ECMA-402, Internal slots of Service Constructors: "each element with a language subtag and a script subtag and a region
/// subtag must be accompanied by another element consisting of only the same language subtag and region subtag but
/// missing the script subtag." ICU's list has zh-Hant-TW and no zh-TW, so zh-TW became zh, which is Simplified Chinese.
/// Only the name is added: ICU knows the script that CLDR's likely subtags give a language in a region. It goes behind
/// the system's own names, so that none of those is found later than before.
inline void addNamesWithoutScript(std::vector<std::u16string> &locales) {
  for (size_t i = 0, own = locales.size(); i < own; ++i)
    if (std::optional<std::u16string> tag = withoutScript(locales[i]);
        tag && std::find(locales.begin(), locales.end(), *tag) == locales.end())
      locales.push_back(std::move(*tag));
}

/// [[AvailableLocales]] for the platform's \p list, one name per line ("zh_Hant_TW" or "zh-Hant-TW"). \p canonicalize
/// gives the canonical tag, or nullopt for a name that is not one.
template <typename Canonicalize>
std::vector<std::u16string> availableLocales(std::u16string_view list, Canonicalize canonicalize) {
  std::vector<std::u16string> locales;
  std::unordered_set<std::u16string> seen;
  for (size_t start = 0; start <= list.size();) {
    size_t end = std::min(list.find(u'\n', start), list.size());
    std::u16string tag(list.substr(start, end - start));
    std::replace(tag.begin(), tag.end(), u'_', u'-');
    if (std::optional<std::u16string> canonical = canonicalize(tag); canonical && seen.insert(*canonical).second)
      locales.push_back(std::move(*canonical));
    start = end + 1;
  }
  addNamesWithoutScript(locales);
  return locales;
}

/// https://402.ecma-international.org/8.0/#sec-bestavailablelocale
inline std::optional<std::u16string> bestAvailableLocale(
    const std::vector<std::u16string> &available,
    const std::u16string &locale) {
  // 1. Let candidate be locale
  std::u16string candidate = locale;
  // 2. Repeat
  while (true) {
    // a. If availableLocales contains an element equal to candidate, return candidate.
    if (std::find(available.begin(), available.end(), candidate) != available.end())
      return candidate;
    // b. Let pos be the character index of the last occurrence of "-" (U+002D) within candidate. If that character does
    // not occur, return undefined.
    size_t pos = candidate.rfind(u'-');
    if (pos == std::u16string::npos)
      return std::nullopt;
    // c. If pos >= 2 and the character "-" occurs at index pos-2 of candidate, decrease pos by 2.
    if (pos >= 2 && candidate[pos - 2] == u'-')
      pos -= 2;
    // d. Let candidate be the substring of candidate from position 0, inclusive, to position pos, exclusive.
    candidate.resize(pos);
  }
}

} // namespace bake_intl
