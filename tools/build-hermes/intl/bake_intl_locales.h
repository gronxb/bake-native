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
#include <map>
#include <mutex>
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

/// A name that only we have, and the names with a script that the system lists for it.
struct AddedName {
  std::u16string name;
  /// Where the first of them in the alphabet stands in the list.
  size_t listed;
  /// The system lists more than this one.
  bool several;
};

/// Completes a system's list of locales: "zh-TW" for "zh-Hant-TW". For every native host, whatever its list comes from.
/// Gives the names it added, sorted; they stand behind the system's own, so that none of those is found later than before.
///
/// ECMA-402, Internal slots of Service Constructors: "each element with a language subtag and a script subtag and a region
/// subtag must be accompanied by another element consisting of only the same language subtag and region subtag but
/// missing the script subtag." ICU's list has zh-Hant-TW and no zh-TW, so zh-TW became zh, which is Simplified Chinese.
inline std::vector<AddedName> addNamesWithoutScript(std::vector<std::u16string> &locales) {
  std::vector<AddedName> added;
  for (size_t i = 0; i < locales.size(); ++i)
    if (std::optional<std::u16string> tag = withoutScript(locales[i]);
        tag && std::find(locales.begin(), locales.end(), *tag) == locales.end())
      added.push_back({std::move(*tag), i, false});
  std::sort(added.begin(), added.end(), [&](const AddedName &a, const AddedName &b) {
    int order = a.name.compare(b.name);
    return order ? order < 0 : locales[a.listed] < locales[b.listed];
  });
  size_t count = 0;
  for (AddedName &entry : added) {
    if (count && added[count - 1].name == entry.name)
      added[count - 1].several = true;
    else if (&added[count++] != &entry)
      added[count - 1] = std::move(entry);
  }
  added.erase(added.begin() + count, added.end());
  for (const AddedName &entry : added)
    locales.push_back(entry.name);
  return added;
}

/// The name to open ICU with for \p tag, which the app sees. An added name gets its script here, because ICU does not find
/// it everywhere: on Android its collator for zh-TW is that of zh. Every other name stays, and so do all extensions.
/// A name that the system lists with one script gets that one. For a name with several, \p likely gives the one of CLDR's
/// likely subtags, as the system knows them; when the system does not list it, the name gets the first in the alphabet.
template <typename Likely>
std::u16string nameForIcu(
    const std::u16string &tag,
    const std::vector<std::u16string> &locales,
    const std::vector<AddedName> &added,
    Likely likely) {
  size_t extension = std::min(tag.find(u"-u-"), tag.size());
  std::u16string name = tag.substr(0, extension);
  auto entry = std::lower_bound(
      added.begin(), added.end(), name, [](const AddedName &a, const std::u16string &b) { return a.name < b; });
  if (entry == added.end() || entry->name != name)
    return tag;
  std::u16string full = locales[entry->listed];
  if (entry->several) {
    std::u16string answer = likely(name);
    // No answer for this name: ICU gets it as it is.
    if (withoutScript(answer) != name)
      return tag;
    if (std::find(locales.begin(), locales.end(), answer) != locales.end())
      full = std::move(answer);
  }
  return full.append(tag, extension, std::u16string::npos);
}

/// What the system calls the likely name of each locale. It is asked once for each: the first question loads ICU's table
/// of likely subtags. From any thread.
class LikelyNames {
 public:
  template <typename Ask>
  std::u16string get(const std::u16string &name, Ask ask) {
    std::lock_guard<std::mutex> lock(mutex_);
    auto it = known_.find(name);
    if (it == known_.end())
      it = known_.emplace(name, ask(name)).first;
    return it->second;
  }

 private:
  std::mutex mutex_;
  std::map<std::u16string, std::u16string> known_;
};

/// The first field of a provider's answer to `locales`: \p user, the user's locale, for a request without a name, and
/// otherwise the name's \p likely one. Never the user's locale for a name: with sr-Latn-RS set, an app that asks for
/// sr-RS would get Latin.
template <typename Likely>
std::u16string localeAnswer(const std::u16string &request, const std::u16string &user, Likely likely) {
  return request.empty() ? user : likely(request);
}

/// [[AvailableLocales]] for the platform's \p list, one name per line ("zh_Hant_TW" or "zh-Hant-TW"). \p canonicalize
/// gives the canonical tag, or nullopt for a name that is not one. Without the names that addNamesWithoutScript adds.
template <typename Canonicalize>
std::vector<std::u16string> systemLocales(std::u16string_view list, Canonicalize canonicalize) {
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
