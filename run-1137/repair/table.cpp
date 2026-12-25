// The name that ICU gets for every locale of a system (#1137). Built twice, with bake_intl_locales.h before and after the repair (-I).
//   Android: table <file>   lines "LIST name" and "LIKELY name answer", as LocaleDump.kt writes them from BakeNativeIntl.locales()
//   Windows: table          asks bake_intl_windows.cpp itself, so the list and the likely names are those of icu.dll
// A line per name: what the app asks for, what it sees, what ICU gets. "asked": how many names the system was asked for.
#ifdef _WIN32
#include "bake_intl_windows.cpp"
#else
#include "bake_intl_locales.h"
#include "bake_intl_message.h"
#endif
#include <cstdio>
#include <fstream>
#include <iostream>
#include <map>
#include <set>

static std::u16string wide(const std::string &s) { return bake_intl::fromUTF8(reinterpret_cast<const uint8_t *>(s.data()), s.size()); }
static std::string text(const std::u16string &s) { std::string out; bake_intl::appendUTF8(out, s.data(), s.size()); return out; }

int main(int argc, char **argv) {
  std::u16string list;
  std::map<std::u16string, std::u16string> file;
#ifdef _WIN32
  (void)argc, (void)argv;
  auto call = [](const std::u16string &name) { // the message of intl.oschema: one string
    std::string request;
    if (!name.empty()) { Writer w; w.str(name); request = w.bytes(); }
    Reader r(reinterpret_cast<const uint8_t *>(request.data()), request.size());
    return locales(*icu(), r);
  };
  if (!icu()) return std::puts("no icu.dll"), 2;
  std::string first = call(u"");
  Reader r(reinterpret_cast<const uint8_t *>(first.data()), first.size());
  r.str(); list = r.str();
  auto system = [&](const std::u16string &name) { std::string a = call(name); Reader r(reinterpret_cast<const uint8_t *>(a.data()), a.size()); return r.str(); };
#else
  if (argc != 2) return 2;
  std::ifstream in(argv[1]);
  for (std::string kind, a, b; in >> kind >> a;) {
    if (kind == "LIST") list += (list.empty() ? u"" : u"\n") + wide(a);
    else if (kind == "LIKELY" && in >> b) file[wide(a)] = wide(b);
    else return std::puts("not a line of LocaleDump"), 2;
  }
  auto system = [&](const std::u16string &name) {
    auto it = file.find(name);
    if (it == file.end()) { std::printf("NO LIKELY NAME for %s\n", text(name).c_str()); std::exit(2); }
    return it->second;
  };
#endif
  auto all = bake_intl::systemLocales(list, [](const std::u16string &tag) { return std::optional<std::u16string>(tag); });
  std::set<std::u16string> names(all.begin(), all.end());
  size_t listed = all.size();
  auto added = bake_intl::addNamesWithoutScript(all);
  for (const auto &l : std::vector<std::u16string>(names.begin(), names.end()))
    if (auto s = bake_intl::withoutScript(l)) names.insert(*s);
  // The 19 names that Android 9 gets, with each script it lists for them, on every system.
  for (const char *l : {"az-Cyrl-AZ", "az-Latn-AZ", "bs-Cyrl-BA", "bs-Latn-BA", "pa-Arab-PK", "pa-Guru-IN", "shi-Latn-MA", "shi-Tfng-MA",
           "sr-Cyrl-BA", "sr-Cyrl-ME", "sr-Cyrl-RS", "sr-Cyrl-XK", "sr-Latn-BA", "sr-Latn-ME", "sr-Latn-RS", "sr-Latn-XK", "uz-Arab-AF",
           "uz-Cyrl-UZ", "uz-Latn-UZ", "vai-Latn-LR", "vai-Vaii-LR", "yue-Hans-CN", "yue-Hant-HK", "zh-Hans-CN", "zh-Hans-HK",
           "zh-Hans-MO", "zh-Hans-SG", "zh-Hant-HK", "zh-Hant-MO", "zh-Hant-TW"}) {
    names.insert(wide(l)); names.insert(*bake_intl::withoutScript(wide(l)));
  }
  std::set<std::u16string> asked;
  for (const auto &name : names) {
    auto seen = bake_intl::bestAvailableLocale(all, name);
    std::string icu = !seen ? "undefined" : text(bake_intl::nameForIcu(*seen, all, added, [&](const std::u16string &n) { asked.insert(n); return system(n); }));
    std::printf("%s\t%s\t%s\n", text(name).c_str(), seen ? text(*seen).c_str() : "undefined", icu.c_str());
  }
  std::printf("listed %zu, added %zu, names %zu, asked %zu:", listed, added.size(), names.size(), asked.size());
  for (const auto &n : asked) std::printf(" %s", text(n).c_str());
  std::puts("");
}
