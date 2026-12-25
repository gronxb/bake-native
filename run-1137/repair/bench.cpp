// The first list of locales in a process, from Android 9's names, in the order given. Built twice, with the header before and after the repair (-I).
#include "bake_intl_locales.h"
#include <chrono>
#include <cstdio>
#include <iostream>
#include <iterator>
int main() {
  std::string s(std::istreambuf_iterator<char>(std::cin), {});
  std::u16string w(s.begin(), s.end());
  auto all = bake_intl::systemLocales(w, [](const std::u16string &t) { return std::optional<std::u16string>(t); });
  auto start = std::chrono::steady_clock::now();
  auto added = bake_intl::addNamesWithoutScript(all);
  long ns = std::chrono::duration_cast<std::chrono::nanoseconds>(std::chrono::steady_clock::now() - start).count();
  std::printf("%zu %zu %ld\n", all.size(), added.size(), ns);
}
