// Smoke of the Windows Intl provider (tools/build-hermes/intl/bake_intl_windows.cpp) over this Windows' icu.dll, without
// Hermes. Its answers for one locale come from icu.dll, whatever language the user has set.
//   bakenative_intl_smoke.exe
#include <cstdio>
#include <string>

#include "bake_intl_abi.h"
#include "bake_intl_message.h"

const bake_intl_provider *bake_intl_windows_provider();

static int failures = 0;

static void check(bool ok, const char *what) {
  std::printf("%s %s\n", ok ? "PASS" : "FAIL", what);
  if (!ok)
    ++failures;
}

static bake_intl::Reader locales(const bake_intl_provider *provider, const bake_intl::Writer &request) {
  std::string answer(1 << 16, '\0');
  size_t written = 0;
  int32_t status = provider->locales(
      provider->ctx,
      reinterpret_cast<const uint8_t *>(request.bytes().data()),
      request.bytes().size(),
      reinterpret_cast<uint8_t *>(&answer[0]),
      answer.size(),
      &written);
  answer.resize(status == 0 ? written : 0);
  return bake_intl::Reader(answer);
}

int main() {
  const bake_intl_provider *provider = bake_intl_windows_provider();
  check(provider != nullptr, "icu.dll has every function the provider needs");
  if (!provider)
    return 1;

  bake_intl::Reader all = locales(provider, bake_intl::Writer());
  std::string user;
  std::u16string name = all.str();
  bake_intl::appendUTF8(user, name.data(), name.size());
  std::printf("  user locale: %s\n", user.c_str());
  check(!name.empty(), "no request: the user's locale");
  check((u"\n" + all.str() + u"\n").find(u"\nko-KR\n") != std::u16string::npos, "no request: the list of locales");

  const char *likely[][2] = {
      {"zh-TW", "zh-Hant-TW"},
      {"zh-CN", "zh-Hans-CN"},
      {"sr-RS", "sr-Cyrl-RS"},
      {"sr-ME", "sr-Latn-ME"},
      {"uz-AF", "uz-Arab-AF"},
  };
  for (const auto &row : likely) {
    std::u16string full = locales(provider, bake_intl::Writer().str(row[0])).str();
    std::string text;
    bake_intl::appendUTF8(text, full.data(), full.size());
    check(text == row[1], (std::string(row[0]) + " with its likely script: " + text).c_str());
  }
  std::printf(failures ? "INTL SMOKE FAILED (%d)\n" : "INTL SMOKE OK\n", failures);
  return failures ? 1 : 0;
}
