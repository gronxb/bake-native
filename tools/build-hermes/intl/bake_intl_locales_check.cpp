// Runs bake_intl_locales.h for bake_intl_locales.test.ts, without Hermes. The first line of the input is the platform's
// list, its names between spaces. The first line of the output is the finished list; then one answer for each question.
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

int main() {
  std::string line;
  std::getline(std::cin, line);
  std::replace(line.begin(), line.end(), ' ', '\n');
  auto locales = availableLocales(wide(line), [](const std::u16string &tag) {
    return tag.find(u'?') == std::u16string::npos ? std::optional<std::u16string>(tag) : std::nullopt;
  });
  for (const auto &l : locales)
    std::cout << utf8(l) << ' ';
  std::cout << '\n';
  while (std::getline(std::cin, line))
    std::cout << utf8(bestAvailableLocale(locales, wide(line)).value_or(u"undefined")) << '\n';
}
