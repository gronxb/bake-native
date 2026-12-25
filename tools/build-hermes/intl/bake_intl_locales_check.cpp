// Runs bake_intl_locales.h for bake_intl_locales.test.ts, without Hermes. The first line of the input is the platform's
// list, the second what the system calls the likely names, both between spaces, and the third the user's locale. The first
// line of the output is the finished list; then each question gets the name the app sees and the one ICU gets. The last line
// has the names that the system was asked for.
#include <iostream>

#include "bake_intl_locales.h"
#include "bake_intl_message.h"

using namespace bake_intl;

static std::u16string wide(const std::string &s) { return fromUTF8(reinterpret_cast<const uint8_t *>(s.data()), s.size()); }

static std::string utf8(std::u16string_view s) {
  std::string out;
  appendUTF8(out, s.data(), s.size());
  return out;
}

static std::vector<std::u16string> words(const std::string &line) {
  return systemLocales(wide(line), [](const std::u16string &tag) {
    return tag.find(u'?') == std::u16string::npos ? std::optional<std::u16string>(tag) : std::nullopt;
  });
}

int main() {
  std::string lines[3];
  for (auto &line : lines) {
    std::getline(std::cin, line);
    std::replace(line.begin(), line.end(), ' ', '\n');
  }
  auto locales = words(lines[0]);
  auto added = addNamesWithoutScript(locales);
  auto likely = words(lines[1]);
  std::u16string user = wide(lines[2]);
  for (const auto &l : locales)
    std::cout << utf8(l) << ' ';
  std::cout << '\n';
  LikelyNames known;
  std::string asked;
  for (std::string line; std::getline(std::cin, line);) {
    std::u16string tag = wide(line);
    auto found = bestAvailableLocale(locales, tag);
    if (!found) {
      std::cout << "undefined\n";
      continue;
    }
    // As PlatformIntlBake.cpp does it: the extension goes to both names.
    std::u16string seen = *found + tag.substr(std::min(tag.find(u"-u-"), tag.size()));
    std::cout << utf8(seen) << ' ' << utf8(nameForIcu(seen, locales, added, [&](const std::u16string &name) {
      return known.get(name, [&](const std::u16string &name) {
        asked += utf8(name) + ' ';
        return localeAnswer(name, user, [&](const std::u16string &tag) {
          for (const auto &l : likely)
            if (withoutScript(l) == tag)
              return l;
          return std::u16string();
        });
      });
    })) << '\n';
  }
  std::cout << asked << '\n';
}
