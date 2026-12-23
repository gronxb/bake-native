#include <formatjs/hermes/supported_values.h>
#include <formatjs/hermes/intl_locale.h>
#include <formatjs/hermes/intl_pluralrules.h>
#include <formatjs/hermes/intl_listformat.h>
#include <formatjs/hermes/intl_displaynames.h>
#include <formatjs/hermes/intl_segmenter.h>
#include <formatjs/hermes/intl_relativetimeformat.h>
#include <formatjs/hermes/intl_durationformat.h>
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
    auto load = [&](const char *method, const char *kind) {
      auto ctor = rt.global().getPropertyAsObject(rt, "Intl").getPropertyAsObject(rt, api.c_str());
      auto add = ctor.getPropertyAsFunction(rt, method);
      std::unordered_set<const char *> seen;
      for (const auto &tag : selected) {
        auto json = datafile::find(rt, kind, tag);
        if (!seen.insert(json.data()).second) continue;
        add.callWithThis(rt, ctor, jsi::String::createFromUtf8(
            rt, reinterpret_cast<const uint8_t *>(json.data()), json.size()));
      }
    };
    if (api == "supportedValuesOf") {
      formatjs::installSupportedValuesOf(rt);
      continue;
    }
    if (api == "Locale") {
      formatjs::installLocale(rt);
      continue;
    }
    if (api == "PluralRules") {
      formatjs::installPluralRules(rt);
      load("__addLocaleData", "PluralRules");
      continue;
    }
    if (api == "ListFormat") {
      formatjs::installListFormat(rt);
      load("__addLocaleData", "ListFormat");
      continue;
    }
    if (api == "DisplayNames") {
      formatjs::installDisplayNames(rt);
      load("__addLocaleData", "DisplayNames");
      continue;
    }
    if (api == "Segmenter") {
      formatjs::installSegmenter(rt);
      continue;
    }
    if (api == "RelativeTimeFormat") {
      formatjs::installRelativeTimeFormat(rt);
      load("__addLocaleData", "RelativeTimeFormat");
      continue;
    }
    if (api == "DurationFormat") {
      formatjs::installDurationFormat(rt);
      load("__addNumberFormatData", "NumberFormat");
      load("__addListFormatData", "ListFormat");
      continue;
    }
    throw jsi::JSError(rt, "Rebuild the host for Intl." + api);
  }
}
