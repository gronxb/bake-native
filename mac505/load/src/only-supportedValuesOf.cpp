#include <formatjs/hermes/supported_values.h>
#include <algorithm>
#include <iterator>
#include <string_view>
#include <unordered_set>
#include <vector>
namespace jsi = facebook::jsi;
#include "../datafile.h"
namespace {

}
extern "C"
#ifdef _MSC_VER
__declspec(dllexport)
#else
__attribute__((visibility("default")))
#endif
void bake_app_install_intl(
    jsi::Runtime &rt, const std::string &version, jsi::Array &locales, jsi::Array &apis) {
  if (version != "2.3.3-bake.1") throw jsi::JSError(rt, "Rebuild the host for this FormatJS version");
  std::vector<std::string> selected;
  for (size_t i = 0; i < locales.size(rt); ++i) {
    auto tag = locales.getValueAtIndex(rt, i).asString(rt).utf8(rt);
    selected.push_back(tag);
  }
  for (size_t i = 0; i < apis.size(rt); ++i) {
    auto api = apis.getValueAtIndex(rt, i).asString(rt).utf8(rt);
    if (api == "supportedValuesOf") {
      formatjs::installSupportedValuesOf(rt);
      continue;
    }
    throw jsi::JSError(rt, "Rebuild the host for Intl." + api);
  }
}
